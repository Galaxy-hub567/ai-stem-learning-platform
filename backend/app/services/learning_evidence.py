"""
Orrery v4 Core Runtime Primitives (inspired by DeepTutor StreamBus/UsageTracker & OpenMAIC POE):
  1. TurnStreamBus — monotonic sequence-numbered event emitter & replay history per turn.
  2. UsageTracker — per-turn prompt/completion token estimation & elapsed latency accounting.
  3. POE-T Learning Evidence — records Predict -> Observe -> Explain -> Transfer evidence rows
     and enforces transfer-gated mastery promotion on the personal Knowledge Graph.
"""
from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
import json
import math
import time
from typing import Any, Optional

from sqlmodel import Session, select

from app.models import ExtractedConceptNode, LearningEvidence, LearningSession, utc_now


class TurnStreamBus:
    """Monotonic sequence-numbered event bus for a single unified learning turn."""

    def __init__(
        self,
        sink: Optional[Callable[[dict[str, Any]], None]] = None,
    ) -> None:
        self._sink = sink
        self._seq = 0
        self._history: list[dict[str, Any]] = []

    @property
    def latest_seq(self) -> int:
        return self._seq

    @property
    def history(self) -> list[dict[str, Any]]:
        return list(self._history)

    def emit(self, event_type: str, data: dict[str, Any]) -> dict[str, Any]:
        self._seq += 1
        envelope = {
            "seq": self._seq,
            "type": event_type,
            "ts": round(time.time(), 3),
            "data": data,
        }
        self._history.append(envelope)
        if self._sink is not None:
            self._sink(envelope)
        return envelope


def estimate_tokens(text: str) -> int:
    """Fast bilingual (Chinese + English/LaTeX) token estimator."""
    if not text:
        return 0
    cjk = sum(1 for ch in text if "\u4e00" <= ch <= "\u9fff")
    other = len(text) - cjk
    return max(1, int(math.ceil(cjk * 1.15 + other / 3.8)))


@dataclass
class UsageTracker:
    """Per-turn model latency & token accounting attached to LearningTurn.usage_json."""

    provider: str = "demo_engine"
    model_name: str = ""
    started_at: float = field(default_factory=time.monotonic)
    prompt_chars: int = 0
    completion_chars: int = 0
    thinking_chars: int = 0
    tool_calls: list[str] = field(default_factory=list)

    def add_prompt(self, text: str) -> None:
        self.prompt_chars += len(text or "")

    def add_completion(self, text: str) -> None:
        self.completion_chars += len(text or "")

    def add_thinking(self, text: str) -> None:
        self.thinking_chars += len(text or "")

    def record_tool(self, name: str) -> None:
        if name and name not in self.tool_calls:
            self.tool_calls.append(name)

    def snapshot(self) -> dict[str, Any]:
        elapsed_ms = int((time.monotonic() - self.started_at) * 1000)
        est_in = max(0, int(math.ceil(self.prompt_chars / 2.2))) if self.prompt_chars else 0
        est_out = max(0, int(math.ceil((self.completion_chars + self.thinking_chars) / 2.2))) if (
            self.completion_chars or self.thinking_chars
        ) else 0
        return {
            "provider": self.provider,
            "model_name": self.model_name,
            "elapsed_ms": elapsed_ms,
            "prompt_chars": self.prompt_chars,
            "completion_chars": self.completion_chars,
            "thinking_chars": self.thinking_chars,
            "est_prompt_tokens": est_in,
            "est_completion_tokens": est_out,
            "est_total_tokens": est_in + est_out,
            "tools": list(self.tool_calls),
        }


POET_STAGES = ("predict", "observe", "explain", "transfer")


def record_poe_evidence(
    db: Session,
    *,
    session_id: int,
    user_id: str,
    node_id: str,
    stage: str,
    prompt_text: str = "",
    learner_response: str = "",
    is_verified: bool = False,
    source_turn_id: Optional[int] = None,
) -> LearningEvidence:
    """Persist one POE-T evidence record for a session node."""
    norm_stage = stage if stage in POET_STAGES else "explain"
    row = LearningEvidence(
        session_id=session_id,
        user_id=user_id,
        node_id=(node_id or "n1")[:64],
        stage=norm_stage,
        prompt_text=(prompt_text or "")[:600],
        learner_response=(learner_response or "")[:2000],
        is_verified=bool(is_verified),
        source_turn_id=source_turn_id,
        created_at=utc_now(),
    )
    db.add(row)
    db.flush()
    return row


def summarize_session_evidence(db: Session, session_id: int) -> dict[str, Any]:
    """Summarize POE-T stage completion per node and overall session mastery proof."""
    rows = db.exec(
        select(LearningEvidence)
        .where(LearningEvidence.session_id == session_id)
        .order_by(LearningEvidence.id.asc())
    ).all()
    by_node: dict[str, dict[str, Any]] = {}
    for r in rows:
        bucket = by_node.setdefault(
            r.node_id,
            {
                "node_id": r.node_id,
                "stages": {s: False for s in POET_STAGES},
                "transfer_verified": False,
                "mastery_state": "new",
                "records": [],
            },
        )
        bucket["stages"][r.stage] = True
        if r.stage == "transfer" and r.is_verified:
            bucket["transfer_verified"] = True
        bucket["records"].append(
            {
                "id": r.id,
                "stage": r.stage,
                "prompt_text": r.prompt_text,
                "learner_response": r.learner_response,
                "is_verified": r.is_verified,
                "source_turn_id": r.source_turn_id,
                "created_at": r.created_at.isoformat(),
            }
        )

    for bucket in by_node.values():
        if bucket["transfer_verified"]:
            bucket["mastery_state"] = "mastered"
        elif bucket["stages"]["explain"] or bucket["stages"]["observe"]:
            bucket["mastery_state"] = "learning"
        elif bucket["stages"]["predict"]:
            bucket["mastery_state"] = "predicted"

    stages_done = {s: any(b["stages"][s] for b in by_node.values()) for s in POET_STAGES}
    transfer_passed = any(b["transfer_verified"] for b in by_node.values())
    return {
        "session_id": session_id,
        "total_records": len(rows),
        "stages_done": stages_done,
        "transfer_passed": transfer_passed,
        "nodes": list(by_node.values()),
    }


def apply_evidence_to_graph(
    db: Session,
    *,
    session: LearningSession,
    user_id: str,
    node_id: str,
    node_title: str,
    statement: str = "",
    transfer_passed: bool = False,
    source_turn_id: Optional[int] = None,
) -> ExtractedConceptNode:
    """
    Update (or upsert) a personal Knowledge Graph node using POE-T evidence.
    STRICT GUARDRAIL (Round 3 Consensus):
      - Observing or explaining alone NEVER marks a node `mastered` (stays `learning`).
      - ONLY passing an independent `transfer` check promotes mastery to `mastered`,
        attaching traceable `session:<id>#turn:<turn_id>` provenance.
    """
    import re as _re

    slug = _re.sub(r"[^a-zA-Z0-9\u4e00-\u9fff]+", "-", f"{session.subject}-{node_title}".strip()).strip("-").lower()[:64]
    if not slug:
        slug = f"{session.subject}-{node_id}"[:64]

    source_ref = f"session:{session.id}" + (f"#turn:{source_turn_id}" if source_turn_id else "")
    existing = db.exec(
        select(ExtractedConceptNode).where(
            ExtractedConceptNode.user_id == user_id,
            ExtractedConceptNode.slug == slug,
        )
    ).first()
    target_mastery = "mastered" if transfer_passed else "learning"

    if existing:
        if transfer_passed:
            existing.mastery = "mastered"
        if statement and not existing.statement:
            existing.statement = statement[:600]
        if source_turn_id:
            existing.source_ref = source_ref
        db.add(existing)
        db.flush()
        return existing

    node = ExtractedConceptNode(
        user_id=user_id,
        slug=slug,
        title=node_title[:120],
        statement=(statement or f"在「{session.title}」中通过 POE-T 探究建立的概念节点")[:600],
        subject=session.subject,
        cluster_label=session.title[:100],
        source_type="session",
        source_ref=source_ref,
        mastery=target_mastery,
    )
    db.add(node)
    db.flush()
    return node


def safe_parse_usage(raw: str) -> Optional[dict[str, Any]]:
    if not raw:
        return None
    try:
        val = json.loads(raw)
        return val if isinstance(val, dict) else None
    except Exception:
        return None
