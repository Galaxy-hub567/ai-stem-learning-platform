"""
Unified Single-Pipeline Learning Runtime for Orrery v4.

Replaces the legacy duplicated state machines in `harness.py` (`respond` vs `stream`)
with ONE authoritative execution path backed by:
  - `TurnStreamBus` (monotonic sequence-numbered SSE events)
  - `UsageTracker` (per-turn token & latency accounting)
  - Chunked textbook retrieval with owner-scoping & page/chapter provenance (fixes [:3000] truncation)
  - Tier-1 Native Mafs Declarative Function Lab (`stem_scene`, L1 SymPy + L2 NumPy verified in <1s)
  - Tier-2 CSP iframe sandbox escape hatch (`interactive-sim-builder`) & `explainer-video-director`
  - 5-stage evidence guardrail (Predict -> Observe -> Explain -> Transfer -> Evidence-backed Graph)
"""
from __future__ import annotations

import json
import random
import re
import threading
from datetime import datetime, timedelta
from typing import Any, Optional

from sqlalchemy import update
from sqlmodel import Session, select

from app.llm.providers import ResolvedLLMConfig
from app.llm.service import chat_tutor_with_llm
from app.llm.validator import extract_and_parse_json
from app.models import (
    LearningEvidence,
    LearningSession,
    LearningTurn,
    OpeningLease,
    ProvinceProfile,
    Textbook,
    TurnCitation,
    utc_now,
)
from app.services.personal_context_service import build_personal_context, citations_for, persist_citations
from app.services.personal_service import propose, memory_out
from app.services.file_parser import retrieve_relevant_excerpts
from app.services.harness_engine import (
    generate_direct_agent_reply,
    generate_plan_and_first_lesson,
    generate_prober_opening,
    generate_teacher_next_step,
    is_greeting_or_casual,
    materialize_demo_widget,
    materialize_video_widget,
    run_extraction_pipeline,
    wants_structured_plan_or_quiz,
)
from app.services.harness_opening import begin_session_write, opening_attempt
from app.services.learning_evidence import (
    TurnStreamBus,
    UsageTracker,
    apply_evidence_to_graph,
    record_poe_evidence,
    safe_parse_usage,
    summarize_session_evidence,
)


def _safe_json(raw: str, default: Any) -> Any:
    try:
        return json.loads(raw) if raw else default
    except Exception:
        return default


def _sanitize_widget_for_client(widget: Any) -> Any:
    """Strip server-side answer key & explanation from unanswered quiz widgets."""
    if not isinstance(widget, dict):
        return widget
    if widget.get("kind") == "quiz" and not widget.get("answered"):
        clean = dict(widget)
        clean.pop("correct_id", None)
        clean.pop("explanation", None)
        return clean
    return widget


def _shuffle_quiz_options(
    options: list[dict[str, Any]],
    correct_id: str,
) -> tuple[list[dict[str, str]], str]:
    """Shuffle quiz options randomly and remap IDs to a/b/c... while preserving the true correct option."""
    target = str(correct_id or "").strip().lower()
    tagged: list[tuple[str, bool]] = []
    matched_right = False
    for opt in options:
        if not isinstance(opt, dict):
            continue
        label = str(opt.get("label") or "").strip()
        if not label:
            continue
        oid = str(opt.get("id") or "").strip().lower()
        is_right = (not matched_right) and bool(oid) and oid == target
        if is_right:
            matched_right = True
        tagged.append((label, is_right))
    if not tagged:
        return [], "a"
    if not any(is_right for _, is_right in tagged):
        tagged[0] = (tagged[0][0], True)
    random.shuffle(tagged)
    remapped: list[dict[str, str]] = []
    new_correct = "a"
    for idx, (label, is_right) in enumerate(tagged):
        oid = chr(97 + idx)
        remapped.append({"id": oid, "label": label})
        if is_right:
            new_correct = oid
    return remapped, new_correct


def _bind_widget_node(
    widget: Any,
    *,
    node_id: str,
    node_title: str,
    shuffle_options: bool = False,
) -> Any:
    """Ensure every persisted quiz/explain widget is strictly bound to its target node."""
    if not isinstance(widget, dict):
        return widget
    kind = widget.get("kind")
    if kind not in {"quiz", "explain"}:
        return widget
    bound = dict(widget)
    raw_nid = str(bound.get("node_id") or "").strip()
    if not raw_nid or raw_nid == "transfer":
        bound["node_id"] = str(node_id or "n1")
    if not str(bound.get("node_title") or "").strip():
        bound["node_title"] = str(node_title or "")
    if kind == "quiz" and shuffle_options and not bound.get("answered"):
        opts = bound.get("options")
        if isinstance(opts, list) and len(opts) >= 2:
            shuffled, new_correct = _shuffle_quiz_options(opts, str(bound.get("correct_id") or "a"))
            if len(shuffled) >= 2:
                bound["options"] = shuffled
                bound["correct_id"] = new_correct
    return bound


def serialize_session(
    db: Session,
    ls: LearningSession,
    turns: Optional[list[LearningTurn]] = None,
    *,
    include_evidence: bool = True,
) -> dict[str, Any]:
    plan = _safe_json(ls.plan_json, {"nodes": [], "edges": []})
    out: dict[str, Any] = {
        "id": ls.id,
        "title": ls.title,
        "subject": ls.subject,
        "mode": ls.mode,
        "phase": ls.phase,
        "textbook_id": ls.textbook_id,
        "chapter_index": ls.chapter_index,
        "pinned_vault_item_id": ls.pinned_vault_item_id,
        "pinned_vault_chunk_id": ls.pinned_vault_chunk_id,
        "plan": plan,
        "current_node_id": ls.current_node_id,
        "extracted_at": ls.extracted_at.isoformat() if ls.extracted_at else None,
        "created_at": ls.created_at.isoformat(),
        "updated_at": ls.updated_at.isoformat(),
    }
    if include_evidence and ls.id is not None:
        out["evidence"] = summarize_session_evidence(db, ls.id)
    if turns is not None:
        refs = citations_for(db, ls.user_id, [t.id for t in turns])
        out["turns"] = [
            {
                "id": t.id,
                "role": t.role,
                "citations": refs.get(t.id, []),
                "phase": t.phase,
                "content_md": t.content_md,
                "widget": _sanitize_widget_for_client(_safe_json(t.widget_json, None)),
                "usage": safe_parse_usage(t.usage_json),
                "mode": t.mode,
                "created_at": t.created_at.isoformat(),
            }
            for t in turns
        ]
    return out


def load_grounded_textbook_context(
    db: Session,
    *,
    user_id: str,
    textbook_id: Optional[int],
    chapter_index: Optional[int],
    query: str,
    max_chars: int = 4800,
) -> tuple[str, list[dict]]:
    """
    Owner-scoped, chunk-retrieved textbook grounding with chapter & page provenance.
    Eliminates both the legacy unauthorized textbook access gap and [:3000] blind truncation.
    """
    if not textbook_id:
        return "", []
    tb = db.get(Textbook, textbook_id)
    if not tb:
        return "", []
    if not tb.is_public and tb.owner_id != user_id:
        return "", []
    chapters = _safe_json(tb.chapters_json, [])
    return retrieve_relevant_excerpts(
        chapters=chapters if isinstance(chapters, list) else [],
        raw_text=tb.raw_text or "",
        chapter_index=chapter_index,
        query=query,
        max_chars=max_chars,
    )


def should_use_native_mafs(subject: str, text: str, explicit_native: bool = False) -> bool:
    if explicit_native:
        return True
    if subject != "math":
        return False
    low = (text or "").lower()
    math_fn_markers = (
        "导数", "切线", "极值", "零点", "单调", "含参", "放缩", "函数", "三角",
        "对数", "指数", "多项式", "二次", "三次", "f(x)", "f'(x)", "sin", "cos",
        "exp", "ln", "e^x", "x^2", "x^3", "斜率", "拐点", "最值",
    )
    return any(k in low for k in math_fn_markers)


def _extract_inline_math_expr(text: str) -> Optional[str]:
    """Best-effort extractor for explicit `f(x) = ...` formulas written in the user prompt."""
    m = re.search(r"f\s*\(\s*x\s*\)\s*=\s*([^\n，。；;？?]{2,80})", text or "")
    if not m:
        return None
    cand = m.group(1).strip().strip("$` ")
    # Stop before Chinese prose commentary
    cand = re.split(r"[\u4e00-\u9fff]", cand, maxsplit=1)[0].strip().rstrip(",.;:")
    cand = cand.replace("·", "*").replace("×", "*").replace("−", "-").replace("e^x", "exp(x)")
    return cand if len(cand) >= 2 else None


def materialize_native_math_scene(
    *,
    topic: str,
    brief: str,
    node_title: str,
    usage: UsageTracker,
) -> dict[str, Any]:
    """
    Build a Tier-1 Native Mafs Declarative Math Lab pre-verified by SymPy + NumPy (L1/L2).
    """
    from app.services.stem_verifier import build_verified_mafs_scene

    usage.record_tool("stem_verifier")
    usage.record_tool("mafs_scene_builder")
    combined = f"{topic}\n{brief}".strip()
    inline_expr = _extract_inline_math_expr(combined)
    poe_prompt = "沿曲线移动切点，观察斜率的正负。改变一个参数后，函数的单调区间和极值点有什么变化？"
    scene = build_verified_mafs_scene(
        topic=combined,
        expr=inline_expr,
        title=node_title,
        poe_prompt=poe_prompt,
    )
    return {
        "kind": "stem_scene",
        "title": scene.get("title") or node_title,
        "brief": brief or topic,
        "scene": scene,
    }


def should_use_native_physics(subject: str, text: str, explicit_native: bool = False) -> bool:
    if explicit_native and subject == "physics":
        return True
    if subject != "physics":
        return False
    low = (text or "").lower()
    physics_markers = (
        "磁场", "电场", "洛伦兹", "组合场", "复合场", "带电粒子", "偏转", "回旋",
        "斜面", "滑块", "摩擦", "动能", "势能", "机械能", "功能关系", "动量", "加速度",
    )
    return any(k in low for k in physics_markers)


def materialize_native_physics_scene(
    *,
    topic: str,
    brief: str,
    node_title: str,
    usage: UsageTracker,
) -> dict[str, Any]:
    """
    Build a Tier-1 Native RK4 Physics Lab pre-verified by L3 conservation & trajectory checks (<1s).
    """
    from app.services.physics_verifier import build_verified_physics_scene

    usage.record_tool("physics_verifier")
    usage.record_tool("rk4_physics_scene_builder")
    combined = f"{topic}\n{brief}".strip()
    poe_prompt = "只改变一个条件，预测物体的速度会怎样变化。比较前后两次运动，哪些读数能说明原因？"
    scene = build_verified_physics_scene(
        topic=combined,
        title=node_title,
        poe_prompt=poe_prompt,
    )
    return {
        "kind": "physics_scene",
        "title": scene.get("title") or node_title,
        "brief": brief or topic,
        "scene": scene,
    }


def should_use_native_chemistry(subject: str, text: str, explicit_native: bool = False) -> bool:
    if explicit_native and subject == "chemistry":
        return True
    if subject != "chemistry":
        return False
    low = (text or "").lower()
    chem_markers = (
        "分子", "构型", "杂化", "键角", "极性", "甲烷", "ch4", "乙烯", "c2h4", "苯", "c6h6",
        "乙醇", "h2o", "nh3", "co2", "vsepr", "3d", "平衡", "勒夏特列", "转化率", "速率",
        "合成氨", "催化剂", "压强", "温度", "可逆反应",
    )
    return any(k in low for k in chem_markers)


def materialize_native_chemistry_scene(
    *,
    topic: str,
    brief: str,
    node_title: str,
    usage: UsageTracker,
) -> dict[str, Any]:
    """
    Build a Tier-1 Native Chemistry 3D Molecule or Le Chatelier Equilibrium Lab pre-verified by L3 (<1s).
    """
    from app.services.chemistry_verifier import build_verified_chemistry_scene

    usage.record_tool("chemistry_verifier")
    usage.record_tool("chemistry_scene_builder")
    combined = f"{topic}\n{brief}".strip()
    poe_prompt = "先作一个预测，再比较两次观察的结果。哪些变化取决于实验条件，哪些性质保持不变？"
    scene = build_verified_chemistry_scene(
        topic=combined,
        title=node_title,
        poe_prompt=poe_prompt,
    )
    return {
        "kind": "chemistry_scene",
        "title": scene.get("title") or node_title,
        "brief": brief or topic,
        "scene": scene,
    }


def _build_transfer_quiz(
    node_title: str,
    subject: str,
    topic: str,
    *,
    cfg: Optional[ResolvedLLMConfig] = None,
    context_md: str = "",
    node_id: str = "n1",
) -> dict[str, Any]:
    """
    Independent transfer check required before promoting a node to mastered.
    - When a live LLM is configured, generates a genuine topic-specific 3-option transfer check,
      randomly shuffles options/correct_id, and sets `is_fallback_template=False`.
    - When offline/unconfigured or generation fails, shuffles the fallback template options and
      sets `is_fallback_template=True` so grading NEVER certifies fake mastery.
    """
    bound_node_id = str(node_id or "n1").strip() or "n1"
    bound_node_title = str(node_title or topic or "当前节点").strip()
    sub_cn = {"math": "高中数学", "physics": "高中物理", "chemistry": "高中化学"}.get(subject, "高中数理化")

    if cfg is not None and cfg.source != "unconfigured":
        sys_p = (
            f"你是严谨的{sub_cn}命题教师。请严格围绕当前学习节点设计 1 道独立的「迁移检验」3 选 1 单选题，"
            "考查学生换条件、换参数或换情景后是否真正掌握规律，绝不使用空泛万能模板。\n"
            "严格输出单个合法 JSON（LaTeX 反斜杠双写）：\n"
            '{"question":"具体迁移题干（含具体情景或表达式）",'
            '"options":[{"id":"a","label":"选项1"},{"id":"b","label":"选项2"},{"id":"c","label":"选项3"}],'
            '"correct_id":"a","explanation":"2句话以内讲清依据与避坑点"}'
        )
        usr_parts = [f"学科：{sub_cn}", f"课程主题：{topic}", f"当前节点：{bound_node_title}"]
        if context_md.strip():
            usr_parts.append(f"刚刚讲解的上下文：\n{context_md.strip()[:1400]}")
        try:
            raw = chat_tutor_with_llm(cfg, sys_p, [{"role": "user", "content": "\n\n".join(usr_parts)}])
            parsed = extract_and_parse_json(raw)
            if isinstance(parsed, dict):
                q_text = str(parsed.get("question") or "").strip()
                raw_opts = parsed.get("options")
                raw_cid = str(parsed.get("correct_id") or "").strip().lower()
                exp_text = str(parsed.get("explanation") or "").strip()
                if q_text and len(q_text) >= 8 and isinstance(raw_opts, list) and len(raw_opts) >= 3:
                    cleaned_opts = [
                        {
                            "id": str(o.get("id") or chr(97 + idx)).strip().lower(),
                            "label": str(o.get("label") or "").strip(),
                        }
                        for idx, o in enumerate(raw_opts[:3])
                        if isinstance(o, dict) and str(o.get("label") or "").strip()
                    ]
                    unique_labels = {o["label"] for o in cleaned_opts}
                    valid_ids = {o["id"] for o in cleaned_opts if o["id"]}
                    if (
                        len(cleaned_opts) == 3
                        and len(unique_labels) == 3
                        and len(valid_ids) == 3
                        and raw_cid in valid_ids
                    ):
                        shuffled_opts, new_correct_id = _shuffle_quiz_options(cleaned_opts, raw_cid)
                        return {
                            "kind": "quiz",
                            "role": "transfer",
                            "node_id": bound_node_id,
                            "node_title": bound_node_title,
                            "question": q_text,
                            "options": shuffled_opts,
                            "correct_id": new_correct_id,
                            "explanation": exp_text or f"需回到「{bound_node_title}」的核心定义与适用条件逐项判断。",
                            "allow_dont_know": True,
                            "is_fallback_template": False,
                        }
        except Exception:
            pass

    if subject == "math":
        question = f"【迁移检验 · {bound_node_title}】若保持主体函数结构不变，将含参项系数 $a$ 增大为原来的 2 倍，以下哪项判别策略最严谨？"
        raw_options = [
            {"id": "a", "label": "重新求导令 $f'(x)=0$ 定位临界点，并按参数分界值讨论导数变号区间"},
            {"id": "b", "label": "极值点横坐标一定直接变为原来的 2 倍，单调区间数量不变"},
            {"id": "c", "label": "参数仅上下平移图像，不影响导数零点个数与极值存在性"},
        ]
        explanation = "含参函数系数改变往往同时影响导函数 $f'(x)$ 的零点位置与个数，必须回到 $f'(x)=0$ 做临界分类讨论。"
    elif subject == "physics":
        question = f"【迁移检验 · {bound_node_title}】若将「{topic[:18]}」中的关键控制量（如磁感应强度 $B$ 或倾角 $\\theta$）加倍，如何判断运动临界状态？"
        raw_options = [
            {"id": "a", "label": "回到动力学/几何约束方程，检查临界半径或加速度幂次关系并重新检验边界条件"},
            {"id": "b", "label": "所有临界速度、位移与时间都会同比例线性变为原来的 2 倍"},
            {"id": "c", "label": "只要初速度不变，临界轨迹几何形状与边界相切条件就不变"},
        ]
        explanation = "物理临界条件通常呈非线性幂次或几何相切约束，必须回到原始方程与边界条件逐项检验。"
    else:
        question = f"【迁移检验 · {bound_node_title}】若在「{topic[:18]}」达到平衡后仅改变温度（其余条件不变），下列推理正确的是？"
        raw_options = [
            {"id": "a", "label": "平衡常数 $K$ 必然改变，需比较新的 $Q$ 与 $K(T)$ 判断移动方向与新转化率"},
            {"id": "b", "label": "只要加入高效催化剂即可抵消温度变化带来的平衡移动"},
            {"id": "c", "label": "温度升高一定使所有化学反应的平衡转化率同步提高"},
        ]
        explanation = "温度是唯一改变平衡常数 $K$ 的因素，需结合 $\\Delta H$ 正负与 $Q$、$K$ 关系重新判定移动方向。"

    shuffled_opts, new_correct_id = _shuffle_quiz_options(raw_options, "a")
    return {
        "kind": "quiz",
        "role": "transfer",
        "node_id": bound_node_id,
        "node_title": bound_node_title,
        "question": question,
        "options": shuffled_opts,
        "correct_id": new_correct_id,
        "explanation": explanation,
        "allow_dont_know": True,
        "is_fallback_template": True,
    }


def _fetch_turns(db: Session, session_id: int, *, limit: int | None = None) -> list[LearningTurn]:
    return list(
        db.exec(
            select(LearningTurn)
            .where(LearningTurn.session_id == session_id)
            .order_by(LearningTurn.id.asc())
            .limit(limit)
        ).all()
    )


_OPENING_FAILURES = {"unconfigured", "llm_error"}


def _next_session_version(prev: datetime) -> datetime:
    """Guarantee a strictly newer version timestamp even within the same OS clock tick."""
    now = utc_now()
    if prev.tzinfo is None:
        now = now.replace(tzinfo=None)
    if now <= prev:
        now = prev + timedelta(microseconds=1)
    return now


def _can_generate_opening(db: Session, ls: LearningSession, turns: list[LearningTurn]) -> bool:
    """Only a deferred question or that question plus a single failed opening is eligible."""
    if ls.phase not in {"probing", "teaching"} or ls.current_node_id or ls.extracted_at:
        return False
    plan = _safe_json(ls.plan_json, None)
    if not isinstance(plan, dict) or plan.get("nodes") or plan.get("edges") or plan.get("share_source"):
        return False
    if len(turns) not in {1, 2} or turns[0].role != "user":
        return False
    if len(turns) == 2:
        reply = turns[1]
        if reply.role != "assistant" or reply.mode not in _OPENING_FAILURES or reply.widget_json:
            return False
    return db.exec(select(LearningEvidence.id).where(LearningEvidence.session_id == ls.id).limit(1)).first() is None


def execute_harness_turn(
    db: Session,
    *,
    session_id: int,
    user_id: str,
    province_code: str,
    cfg: ResolvedLLMConfig,
    message: str = "",
    answer: Optional[dict[str, Any]] = None,
    observation_summary: str = "",
    request_demo: bool = False,
    request_native_lab: bool = False,
    request_video: bool = False,
    initial_run: bool = False,
    use_personal_vault: Optional[bool] = None,
    vault_pin: tuple[str, str | None] | None = None,
    image_data_url: Optional[str] = None,
    allow_offline_fallback: bool = False,
    bus: Optional[TurnStreamBus] = None,
    cancel_event: Optional[threading.Event] = None,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """
    SINGLE AUTHORITATIVE TURN RUNTIME used by BOTH `/respond` and `/stream`.
    Returns `(serialized_session, usage_snapshot)`.
    """
    usage = UsageTracker(
        provider=cfg.provider if cfg.source != "unconfigured" else "demo_engine",
        model_name=cfg.model_name or "",
    )

    def emit(ev_type: str, payload: dict[str, Any]) -> None:
        if ev_type == "thinking" and payload.get("delta"):
            usage.add_thinking(str(payload["delta"]))
        elif ev_type == "delta" and payload.get("delta"):
            usage.add_completion(str(payload["delta"]))
        if bus is not None:
            bus.emit(ev_type, payload)

    def _cancelled() -> bool:
        return cancel_event is not None and cancel_event.is_set()

    def _finish():
        current = db.get(LearningSession, session_id, populate_existing=True)
        if not current or current.user_id != user_id:
            raise ValueError("学习会话不存在")
        snap = usage.snapshot()
        out = serialize_session(db, current, _fetch_turns(db, session_id))
        db.rollback()
        emit("usage", snap)
        emit("session", out)
        return out, snap

    def _latest_turn_id() -> int | None:
        return db.exec(select(LearningTurn.id).where(
            LearningTurn.session_id == session_id,
        ).order_by(LearningTurn.id.desc()).limit(1)).first()

    def _claim_reply(version: datetime, *, owner: str | None = None,
                     last_turn_id: int | None = None) -> LearningSession | None:
        """Fence a late model result before publishing progress or any dependent writes."""
        db.rollback()
        if _cancelled():
            return None
        begin_session_write(db)
        claimed = db.execute(
            update(LearningSession).where(
                LearningSession.id == session_id,
                LearningSession.user_id == user_id,
                LearningSession.updated_at == version,
            ).values(updated_at=_next_session_version(version)).execution_options(synchronize_session=False)
        )
        if claimed.rowcount != 1:
            db.rollback()
            return None
        # The parent row is locked until commit, also serializing lease takeovers.
        if owner:
            token = db.exec(select(OpeningLease.token).where(
                OpeningLease.session_id == session_id, OpeningLease.version == version,
            )).first()
            if token != owner:
                db.rollback()
                return None
        elif _latest_turn_id() != last_turn_id:
            db.rollback()
            return None
        return db.get(LearningSession, session_id, populate_existing=True)

    def _commit_generated() -> bool:
        # Each delivered stage survives a disconnect. Discard only the unfinished stage.
        if _cancelled():
            db.rollback()
            return False
        db.commit()
        return True

    published_version: datetime | None = None
    published_reply_id: int | None = None
    superseded = False

    def _commit_reply(candidate=None, personal_ctx=None):
        nonlocal published_version, published_reply_id
        if _cancelled():
            db.rollback()
            return False
        reply = next(t for t in db.new if isinstance(t, LearningTurn) and t.role == "assistant")
        db.flush()
        if personal_ctx is not None and reply.mode not in _OPENING_FAILURES:
            persist_citations(db, user_id, reply, personal_ctx)
        published_version, published_reply_id = ls.updated_at, reply.id
        if not _commit_generated():
            return False
        if bus is not None and personal_ctx and personal_ctx.sources:
            refs = citations_for(db, user_id, [published_reply_id]).get(published_reply_id, [])
            if refs:
                emit("citations", {"turn_id": published_reply_id, "citations": refs})
        if bus is not None and candidate:
            emit("memory_candidates", {"candidates": [json.loads(json.dumps(memory_out(candidate), default=str))]})
        return True

    def _commit_extra() -> None:
        # A slow demo, video or graph extraction belongs to its own reply.
        # Never append it after the learner has moved on in another window.
        nonlocal superseded
        if _cancelled():
            db.rollback()
            return
        with db.no_autoflush:
            begin_session_write(db)
            version = db.exec(select(LearningSession.updated_at).where(
                LearningSession.id == session_id, LearningSession.user_id == user_id,
            ).with_for_update()).first()
            if version != published_version or db.exec(select(LearningTurn.id).where(
                LearningTurn.session_id == session_id, LearningTurn.role == "user",
                LearningTurn.id > published_reply_id,
            ).limit(1)).first() is not None:
                superseded = True
                db.rollback()
                return
        _commit_generated()

    def _emit_session_now(target_session: LearningSession) -> None:
        if bus is not None:
            snapshot = serialize_session(db, target_session, _fetch_turns(db, session_id))
            db.rollback()
            emit("session", snapshot)

    def _attach_demo_or_native(
        *,
        fallback_node_title: str,
        title: str,
        brief: str,
        explanation_md: str,
        img_url: Optional[str],
        phase_name: str,
    ) -> None:
        if _cancelled():
            return
        use_native_math = should_use_native_mafs(
            ls_subject,
            f"{ls_title} {title} {brief}",
            explicit_native=request_native_lab and ls_subject == "math",
        )
        if use_native_math:
            emit("status", {
                "stage": "demo",
                "label": "正在绘制函数图像，核对导数与特征点…",
                "detail": title,
            })
            scene_w = materialize_native_math_scene(
                topic=ls_title,
                brief=brief or ls_title,
                node_title=title or fallback_node_title,
                usage=usage,
            )
            ver = scene_w["scene"].get("verification") or {}
            ver_tag = "✓ 符号与数值演算已校验" if ver.get("verified") else "待进一步验算"
            db.add(
                LearningTurn(
                    session_id=session_id,
                    role="demo_artifact",
                    phase=phase_name,
                    content_md=f"函数图像已绘制：**{scene_w['title']}**（{ver_tag}）",
                    widget_json=json.dumps(scene_w, ensure_ascii=False),
                    usage_json=json.dumps(usage.snapshot(), ensure_ascii=False),
                    mode="native_mafs",
                )
            )
            _commit_extra()
            return

        use_native_phys = should_use_native_physics(
            ls_subject,
            f"{ls_title} {title} {brief}",
            explicit_native=request_native_lab and ls_subject == "physics",
        )
        if use_native_phys:
            emit("status", {
                "stage": "demo",
                "label": "正在计算运动轨迹，核对守恒关系…",
                "detail": title,
            })
            phys_w = materialize_native_physics_scene(
                topic=ls_title,
                brief=brief or ls_title,
                node_title=title or fallback_node_title,
                usage=usage,
            )
            ver = phys_w["scene"].get("verification") or {}
            ver_tag = "✓ 物理守恒与轨迹已校验" if ver.get("verified") else "待进一步验算"
            db.add(
                LearningTurn(
                    session_id=session_id,
                    role="demo_artifact",
                    phase=phase_name,
                    content_md=f"运动轨迹已绘制：**{phys_w['title']}**（{ver_tag}）",
                    widget_json=json.dumps(phys_w, ensure_ascii=False),
                    usage_json=json.dumps(usage.snapshot(), ensure_ascii=False),
                    mode="native_rk4",
                )
            )
            _commit_extra()
            return

        use_native_chem = should_use_native_chemistry(
            ls_subject,
            f"{ls_title} {title} {brief}",
            explicit_native=request_native_lab and ls_subject == "chemistry",
        )
        if use_native_chem:
            emit("status", {
                "stage": "demo",
                "label": "正在核对化学平衡或分子构型…",
                "detail": title,
            })
            chem_w = materialize_native_chemistry_scene(
                topic=ls_title,
                brief=brief or ls_title,
                node_title=title or fallback_node_title,
                usage=usage,
            )
            ver = chem_w["scene"].get("verification") or {}
            ver_tag = "✓ 化学计量与平衡已校验" if ver.get("verified") else "待进一步验算"
            db.add(
                LearningTurn(
                    session_id=session_id,
                    role="demo_artifact",
                    phase=phase_name,
                    content_md=f"化学实验已就绪：**{chem_w['title']}**（{ver_tag}）",
                    widget_json=json.dumps(chem_w, ensure_ascii=False),
                    usage_json=json.dumps(usage.snapshot(), ensure_ascii=False),
                    mode="native_chemistry",
                )
            )
            _commit_extra()
            return

        if cfg.source == "unconfigured" and not allow_offline_fallback:
            return
        usage.record_tool("interactive-sim-builder")
        emit("status", {
            "stage": "demo",
            "label": "正在准备交互演示…",
            "detail": title or ls_title,
        })
        try:
            demo_w = materialize_demo_widget(
                cfg,
                subject=ls_subject,
                title=title or ls_title,
                brief=brief or ls_title,
                explanation_md=explanation_md,
                allow_offline_fallback=allow_offline_fallback,
                image_data_url=img_url,
                on_event=emit,
            )
            db.add(
                LearningTurn(
                    session_id=session_id,
                    role="demo_artifact",
                    phase=phase_name,
                    content_md=f"交互演示已就绪：**{demo_w['title']}**",
                    widget_json=json.dumps(demo_w, ensure_ascii=False),
                    usage_json=json.dumps(usage.snapshot(), ensure_ascii=False),
                    mode=demo_w["artifact"]["engine_mode"],
                )
            )
        except ValueError as exc:
            db.add(
                LearningTurn(
                    session_id=session_id,
                    role="assistant",
                    phase=phase_name,
                    content_md=f"动态交互仿真未生成：{exc}",
                    mode="skill_notice",
                )
            )
        _commit_extra()

    ls = db.get(LearningSession, session_id, populate_existing=initial_run)
    if not ls or ls.user_id != user_id:
        raise ValueError("学习会话不存在")

    # ── CASE A: Deferred opening or explicit recovery of the same opening ──
    if initial_run:
        # Three rows already disqualify a replay. Only final snapshots need the full history.
        opening_turns = _fetch_turns(db, session_id, limit=3)
        if _cancelled() or not _can_generate_opening(db, ls, opening_turns):
            return _finish()
        opening_version = ls.updated_at

        def waiting_for_opening() -> None:
            emit("status", {"stage": "waiting", "label": "这堂课正在生成，请稍候…"})

        with opening_attempt(db, session_id, user_id, opening_version, cancel_event, waiting_for_opening) as owner:
            if not owner or _cancelled():
                return _finish()
            ls = db.get(LearningSession, session_id, populate_existing=True)
            if not ls or ls.user_id != user_id:
                raise ValueError("学习会话不存在")
            opening_turns = _fetch_turns(db, session_id, limit=3)
            if _cancelled() or ls.updated_at != opening_version or not _can_generate_opening(db, ls, opening_turns):
                return _finish()

            opening_ids = [t.id for t in opening_turns]
            opening = opening_turns[0]
            if len(opening_turns) == 2:
                # Recovery is always an online attempt using the original attachment.
                allow_offline_fallback = False
                vault_pin = None
                image_data_url = None
            request_native_lab = False

            ls_title = ls.title
            ls_subject = ls.subject
            ls_phase = ls.phase
            ls_textbook_id = ls.textbook_id
            ls_chapter_index = ls.chapter_index
            opening_text = opening.content_md or ls_title
            attachment = _safe_json(opening.widget_json, {})
            opening_img = image_data_url
            if isinstance(attachment, dict) and attachment.get("kind") == "user_image":
                opening_img = attachment.get("image_data_url")

            prov = db.get(ProvinceProfile, province_code)
            prov_name = prov.name if prov else province_code

            enabled = ls.use_personal_vault if use_personal_vault is None else use_personal_vault
            if ls.use_personal_vault is False:
                enabled = False
            query_text = f"{opening_text} {ls_title}".strip()
            personal = build_personal_context(
                db, user_id=user_id, session_id=session_id, subject=ls_subject, query=query_text, enabled=enabled,
                pinned_vault_item_id=vault_pin[0] if vault_pin else ls.pinned_vault_item_id,
                pinned_vault_chunk_id=vault_pin[1] if vault_pin else ls.pinned_vault_chunk_id,
            )
            if personal.province_code:
                target = db.get(ProvinceProfile, personal.province_code)
                if target:
                    prov_name = target.name
            if personal.prompt:
                usage.add_prompt(personal.prompt)
                usage.record_tool("personal_vault")
            excerpt, citations = load_grounded_textbook_context(
                db,
                user_id=user_id,
                textbook_id=ls_textbook_id,
                chapter_index=ls_chapter_index,
                query=query_text,
            )
            if citations:
                usage.record_tool("textbook_chunk_retriever")
                emit("status", {
                    "stage": "grounding",
                    "label": f"已检索教材 {len(citations)} 个关联片段（含页码溯源）",
                    "detail": ", ".join(c["page_hint"] for c in citations[:4]),
                })

            if _cancelled():
                db.rollback()
                return _finish()
            # Release any read transaction/connection before the potentially long model call.
            db.rollback()

            usage.add_prompt(opening_text + excerpt)
            casual = is_greeting_or_casual(opening_text) and not opening_img and not ls_textbook_id
            probing = ls_phase == "probing" and not casual
            structured = not probing and not casual and wants_structured_plan_or_quiz(opening_text)
            stage, action = (
                ("probe", "准备一道预测题") if probing else
                ("plan", "规划学习路线与第 1 步精讲") if structured else
                ("thinking", "准备回复")
            )
            emit("status", {
                "stage": stage,
                "label": f"正在{'识图并' if opening_img else ''}{action}…",
                "detail": opening_text[:60],
            })
            options = dict(
                subject=ls_subject, prov_name=prov_name, source_excerpt=excerpt,
                personal_context=personal.prompt, image_data_url=opening_img,
                allow_offline_fallback=allow_offline_fallback, on_event=emit, cancel_event=cancel_event,
            )
            new_plan = {"nodes": [], "edges": []}
            widget = inline_widget = demo_brief = None
            if probing:
                if cfg.source == "unconfigured":
                    options["on_event"] = None
                lesson_md, widget, mode = generate_prober_opening(cfg, topic=opening_text, **options)
                if mode == "demo_engine":
                    lesson_md = "先凭直觉选一个答案。你是根据哪个条件作出判断的？"
            elif structured:
                new_plan, lesson_md, widget, demo_brief, mode = generate_plan_and_first_lesson(
                    cfg, topic=opening_text, probe_summary="学生请求系统规划与分步精讲", **options
                )
            else:
                lesson_md, mode, inline_widget = generate_direct_agent_reply(
                    cfg, user_message=opening_text, **options
                )

            if _cancelled():
                db.rollback()
                return _finish()

            # Short, serialized conditional write guarantees a single publisher across processes.
            try:
                ls = _claim_reply(opening_version, owner=owner)
                if ls is None:
                    return _finish()
                current = _fetch_turns(db, session_id, limit=3)
                if [t.id for t in current] != opening_ids or not _can_generate_opening(db, ls, current):
                    db.rollback()
                    return _finish()

                # Replace a notice only in the transaction that publishes the reply,
                # plan, citations and inline artifact. Cancellation restores the notice atomically.
                if len(current) == 2:
                    db.delete(current[1])
                if vault_pin:
                    ls.pinned_vault_item_id, ls.pinned_vault_chunk_id = vault_pin
                if mode in _OPENING_FAILURES:
                    new_plan = {"nodes": [], "edges": []}
                    widget = inline_widget = demo_brief = None
                elif casual:
                    ls.phase = "teaching"
                ls.plan_json = json.dumps(new_plan, ensure_ascii=False)
                current_node = {"id": "n1", "title": ls.title, "status": "current"}
                if new_plan["nodes"]:
                    current_node = new_plan["nodes"][0]
                    ls.current_node_id = current_node["id"]
                widget = _bind_widget_node(
                    widget, node_id=current_node["id"], node_title=current_node.get("title") or ls.title,
                    shuffle_options=(mode == "demo_engine"),
                )
                usage.add_completion(lesson_md)
                db.add(LearningTurn(
                    session_id=session_id, role="assistant", phase=ls.phase, content_md=lesson_md,
                    widget_json=json.dumps(widget, ensure_ascii=False) if widget else "",
                    usage_json=json.dumps(usage.snapshot(), ensure_ascii=False), mode=mode,
                ))
                if inline_widget is not None:
                    usage.record_tool("inline-artifact")
                    db.add(LearningTurn(
                        session_id=session_id, role="demo_artifact", phase=ls.phase,
                        content_md=f"已实时绘制交互作品：**{inline_widget['title']}**",
                        widget_json=json.dumps(inline_widget, ensure_ascii=False),
                        usage_json=json.dumps(usage.snapshot(), ensure_ascii=False), mode="inline_artifact",
                    ))
                if not _commit_reply(personal_ctx=personal):
                    return _finish()
            except Exception:
                db.rollback()
                raise

            if (
                not _cancelled()
                and not probing and not casual and mode not in _OPENING_FAILURES and inline_widget is None
                and (
                    demo_brief
                    or should_use_native_mafs(ls_subject, opening_text)
                    or should_use_native_physics(ls_subject, opening_text)
                    or should_use_native_chemistry(ls_subject, opening_text)
                )
            ):
                _emit_session_now(ls)
                _attach_demo_or_native(
                    fallback_node_title=current_node.get("title") or ls_title,
                    title=(demo_brief or {}).get("title") or ls_title,
                    brief=(demo_brief or {}).get("brief") or opening_text,
                    explanation_md=lesson_md,
                    img_url=opening_img,
                    phase_name="teaching",
                )
            return _finish()

    turn_version = ls.updated_at
    ls_title, ls_subject, ls_phase = ls.title, ls.subject, ls.phase
    prov = db.get(ProvinceProfile, province_code)
    prov_name = prov.name if prov else province_code

    plan = _safe_json(ls.plan_json, {"nodes": [], "edges": []})
    nodes = plan.get("nodes") or []
    cur_idx = next((i for i, n in enumerate(nodes) if n.get("id") == ls.current_node_id), 0)
    current_node = nodes[cur_idx] if nodes else {"id": "n1", "title": ls.title, "status": "current"}
    # Shared lessons use short stage labels. Evidence belongs to the scientific topic.
    if plan.get("share_source"):
        current_node = {**current_node, "title": ls.title}
    next_node = nodes[cur_idx + 1] if cur_idx + 1 < len(nodes) else None

    query_text = " ".join(p for p in [ls.title, current_node.get("title", ""), message, observation_summary] if p)
    enabled = ls.use_personal_vault if use_personal_vault is None else use_personal_vault
    if answer:
        query_text += " " + str(answer.get("text") or answer.get("thinking") or "")
    personal = build_personal_context(
        db, user_id=user_id, session_id=session_id, subject=ls.subject, query=query_text, enabled=enabled,
        pinned_vault_item_id=vault_pin[0] if vault_pin else ls.pinned_vault_item_id,
        pinned_vault_chunk_id=vault_pin[1] if vault_pin else ls.pinned_vault_chunk_id,
    )
    if personal.province_code:
        target = db.get(ProvinceProfile, personal.province_code)
        if target:
            prov_name = target.name
    if personal.prompt:
        usage.add_prompt(personal.prompt)
        usage.record_tool("personal_vault")
    excerpt, citations = load_grounded_textbook_context(
        db,
        user_id=user_id,
        textbook_id=ls.textbook_id,
        chapter_index=ls.chapter_index,
        query=query_text,
    )
    if citations:
        usage.record_tool("textbook_chunk_retriever")
        emit("status", {
            "stage": "grounding",
            "label": f"已检索教材 {len(citations)} 个关联片段（含页码溯源）",
            "detail": ", ".join(c["page_hint"] for c in citations[:4]),
        })

    # ── CASE B: Ongoing Turn (answer / observation / free chat / demo / video) ──
    learner_summary = (message or "").strip()
    obs_clean = (observation_summary or "").strip()
    answered_role: Optional[str] = None
    transfer_verified_this_turn = False
    answered_turn_id: Optional[int] = None
    answered_node_id: Optional[str] = None
    answered_node_title: Optional[str] = None
    answered_is_fallback_template = False
    duplicate_answer_ignored = False

    if obs_clean:
        record_poe_evidence(
            db,
            session_id=session_id,
            user_id=user_id,
            node_id=current_node.get("id") or "n1",
            stage="observe",
            prompt_text=current_node.get("title") or ls.title,
            learner_response=obs_clean,
            is_verified=True,
        )
        apply_evidence_to_graph(
            db,
            session=ls,
            user_id=user_id,
            node_id=current_node.get("id") or "n1",
            node_title=current_node.get("title") or ls.title,
            transfer_passed=False,
        )
        if not learner_summary:
            learner_summary = f"【实验观察读数】{obs_clean}。请引导我对照初始预测进行解释。"

    if answer is not None:
        target_id = answer.get("turn_id")
        target_turn = db.get(LearningTurn, target_id) if target_id else None
        if target_turn and target_turn.session_id == session_id and target_turn.widget_json:
            original_widget_json = target_turn.widget_json
            w = _safe_json(original_widget_json, {})
            if isinstance(w, dict):
                if w.get("kind") == "quiz":
                    # P0 Integrity: Strictly idempotent — never re-grade or re-emit mastery/memory on already-answered quizzes
                    if w.get("answered"):
                        duplicate_answer_ignored = True
                    else:
                        cid = str(answer.get("choice_id") or "idk").strip().lower()
                        idk_choices = {"idk", "dont_know", "unknown"}
                        raw_opts = w.get("options") or []
                        valid_opt_ids = {
                            str(opt.get("id") or "").strip().lower()
                            for opt in raw_opts
                            if isinstance(opt, dict) and str(opt.get("id") or "").strip()
                        }
                        if valid_opt_ids:
                            if cid not in valid_opt_ids and cid not in idk_choices:
                                raise ValueError(f"无效的选项：{cid}")
                        else:
                            expected_cid = str(w.get("correct_id") or "").strip().lower()
                            if cid not in idk_choices and cid not in {"a", "b", "c", "d", expected_cid}:
                                raise ValueError(f"无效的选项：{cid}")

                        is_idk = cid in idk_choices
                        is_correct = (not is_idk) and (cid == str(w.get("correct_id") or "").strip().lower())
                        thinking_txt = str(answer.get("thinking") or "").strip()
                        role_val = str(w.get("role") or "predict").lower()
                        # P0 Integrity: Fail-closed for legacy transfer quizzes lacking explicit `is_fallback_template: False`
                        if role_val == "transfer":
                            is_fallback = w.get("is_fallback_template") is not False
                        else:
                            is_fallback = bool(w.get("is_fallback_template", False))

                        # Resolve the exact node bound to this quiz (never contaminate another node)
                        raw_quiz_node_id = str(w.get("node_id") or "").strip()
                        if not raw_quiz_node_id or raw_quiz_node_id == "transfer":
                            quiz_node_id = str(current_node.get("id") or "n1")
                        else:
                            quiz_node_id = raw_quiz_node_id
                        matched_plan_node = next((n for n in nodes if n.get("id") == quiz_node_id), None)
                        quiz_node_title = str(
                            w.get("node_title")
                            or (matched_plan_node.get("title") if matched_plan_node else "")
                            or (current_node.get("title") if quiz_node_id == current_node.get("id") else "")
                            or ls.title
                        )

                        poe_stage = "transfer" if role_val == "transfer" else "predict"
                        answered_payload: dict[str, Any] = {
                            "choice_id": cid,
                            "thinking": thinking_txt,
                            "is_correct": is_correct,
                            "is_dont_know": is_idk,
                        }
                        if poe_stage == "transfer" and is_fallback:
                            answered_payload["mastery_certified"] = False
                        w["answered"] = answered_payload
                        w["node_id"] = quiz_node_id
                        w["node_title"] = quiz_node_title
                        if role_val == "transfer" and "is_fallback_template" not in w:
                            w["is_fallback_template"] = is_fallback
                        new_widget_json = json.dumps(w, ensure_ascii=False)

                        # P0 Integrity: Atomic CAS update + POE-T evidence + graph update in ONE transaction.
                        # Flush after CAS UPDATE to verify rowcount == 1, record evidence, then commit once
                        # so a mid-flight error can never leave a quiz answered without evidence.
                        cas_res = db.exec(
                            update(LearningTurn)
                            .where(
                                LearningTurn.id == target_turn.id,
                                LearningTurn.session_id == session_id,
                                LearningTurn.widget_json == original_widget_json,
                            )
                            .values(widget_json=new_widget_json)
                        )
                        db.flush()
                        if (cas_res.rowcount or 0) != 1:
                            if obs_clean:
                                db.commit()
                            else:
                                db.rollback()
                            db.refresh(target_turn)
                            duplicate_answer_ignored = True
                        else:
                            # CRITICAL GUARD: fallback / legacy template transfer quiz NEVER certifies mastery
                            effective_transfer_passed = (not is_fallback) and is_correct
                            effective_verified = effective_transfer_passed if poe_stage == "transfer" else is_correct
                            try:
                                record_poe_evidence(
                                    db,
                                    session_id=session_id,
                                    user_id=user_id,
                                    node_id=quiz_node_id,
                                    stage=poe_stage,
                                    prompt_text=str(w.get("question") or ""),
                                    learner_response=f"choice={cid}; thinking={thinking_txt}",
                                    is_verified=effective_verified,
                                    source_turn_id=target_turn.id,
                                )
                                if poe_stage == "transfer":
                                    apply_evidence_to_graph(
                                        db,
                                        session=ls,
                                        user_id=user_id,
                                        node_id=quiz_node_id,
                                        node_title=quiz_node_title,
                                        statement=str(w.get("explanation") or ""),
                                        transfer_passed=effective_transfer_passed,
                                        source_turn_id=target_turn.id,
                                    )
                                db.commit()
                            except Exception:
                                db.rollback()
                                raise
                            db.refresh(target_turn)
                            answered_turn_id = target_turn.id
                            answered_is_fallback_template = is_fallback
                            answered_node_id = quiz_node_id
                            answered_node_title = quiz_node_title
                            answered_role = role_val
                            if poe_stage == "transfer":
                                transfer_verified_this_turn = effective_transfer_passed
                            learner_summary = (
                                "我选择了「不太确定」，请从直觉起点帮我搭建。"
                                if is_idk
                                else f"我选择了选项 {cid.upper()}（{'答对了' if is_correct else '答错了'}）"
                                + (f"，我的思路：{thinking_txt}" if thinking_txt else "")
                            )
                elif w.get("kind") == "explain":
                    if w.get("answered"):
                        duplicate_answer_ignored = True
                    else:
                        answered_turn_id = target_turn.id
                        txt = str(answer.get("text") or "").strip()
                        explain_node_id = str(w.get("node_id") or current_node.get("id") or "n1")
                        matched_plan_node = next((n for n in nodes if n.get("id") == explain_node_id), None)
                        explain_node_title = str(
                            w.get("node_title")
                            or (matched_plan_node.get("title") if matched_plan_node else "")
                            or (current_node.get("title") if explain_node_id == current_node.get("id") else "")
                            or ls.title
                        )
                        answered_node_id = explain_node_id
                        answered_node_title = explain_node_title
                        w["answered"] = {"text": txt, "verdict": "submitted"}
                        w["node_id"] = explain_node_id
                        w["node_title"] = explain_node_title
                        target_turn.widget_json = json.dumps(w, ensure_ascii=False)
                        db.add(target_turn)
                        answered_role = "explain"
                        record_poe_evidence(
                            db,
                            session_id=session_id,
                            user_id=user_id,
                            node_id=explain_node_id,
                            stage="explain",
                            prompt_text=str(w.get("prompt") or ""),
                            learner_response=txt,
                            is_verified=len(txt) >= 6,
                            source_turn_id=target_turn.id,
                        )
                        apply_evidence_to_graph(
                            db,
                            session=ls,
                            user_id=user_id,
                            node_id=explain_node_id,
                            node_title=explain_node_title,
                            transfer_passed=False,
                            source_turn_id=target_turn.id,
                        )
                        learner_summary = f"我的口述解释：{txt}"

    if duplicate_answer_ignored and not learner_summary and not obs_clean and not request_demo and not request_native_lab and not request_video and not image_data_url:
        return _finish()

    if not learner_summary and not request_demo and not request_native_lab and not request_video and not image_data_url:
        raise ValueError("请输入回复、作答交互卡片，或粘贴一张题目/草稿图片")

    if learner_summary or image_data_url:
        if vault_pin:
            ls.pinned_vault_item_id, ls.pinned_vault_chunk_id = vault_pin
        submitted = LearningTurn(
            session_id=session_id,
            role="user",
            phase=ls_phase,
            content_md=learner_summary or "（上传了一张图片，请识图并解答/点评）",
            widget_json=(
                json.dumps({"kind": "user_image", "image_data_url": image_data_url}, ensure_ascii=False)
                if image_data_url
                else ""
            ),
            mode="user",
        )
        db.add(submitted)
        db.flush()
        last_turn_id = submitted.id
        # A disconnect may discard the generated reply, never the student's input.
        db.commit()
        _emit_session_now(ls)
    else:
        last_turn_id = _latest_turn_id()

    usage.add_prompt(learner_summary + excerpt)
    if _cancelled():
        return _finish()

    if ls_phase == "probing":
        db.rollback()
        emit("status", {
            "stage": "plan",
            "label": "正在根据你的回答安排学习步骤…",
            "detail": learner_summary[:60],
        })
        new_plan, lesson_md, widget, demo_brief, mode = generate_plan_and_first_lesson(
            cfg,
            topic=ls_title,
            subject=ls_subject,
            prov_name=prov_name,
            probe_summary=learner_summary,
            source_excerpt=excerpt,
            personal_context=personal.prompt,
            image_data_url=image_data_url,
            allow_offline_fallback=allow_offline_fallback,
            on_event=emit,
            cancel_event=cancel_event,
        )
        ls = _claim_reply(turn_version, last_turn_id=last_turn_id)
        if ls is None:
            return _finish()
        if vault_pin and not (learner_summary or image_data_url):
            ls.pinned_vault_item_id, ls.pinned_vault_chunk_id = vault_pin
        usage.add_completion(lesson_md)
        if mode in {"unconfigured", "llm_error"} or not new_plan.get("nodes"):
            db.add(
                LearningTurn(
                    session_id=session_id,
                    role="assistant",
                    phase=ls.phase,
                    content_md=lesson_md,
                    widget_json="",
                    usage_json=json.dumps(usage.snapshot(), ensure_ascii=False),
                    mode=mode,
                )
            )
            if not _commit_reply(personal_ctx=personal):
                return _finish()
            _emit_session_now(ls)
        else:
            ls.phase = "teaching"
            ls.plan_json = json.dumps(new_plan, ensure_ascii=False)
            first_node = new_plan["nodes"][0]
            ls.current_node_id = first_node["id"]
            widget = _bind_widget_node(
                widget,
                node_id=first_node["id"],
                node_title=first_node.get("title") or ls.title,
                shuffle_options=(mode == "demo_engine"),
            )
            db.add(
                LearningTurn(
                    session_id=session_id,
                    role="assistant",
                    phase="teaching",
                    content_md=lesson_md,
                    widget_json=json.dumps(widget, ensure_ascii=False) if widget else "",
                    usage_json=json.dumps(usage.snapshot(), ensure_ascii=False),
                    mode=mode,
                )
            )
            if not _commit_reply(personal_ctx=personal):
                return _finish()
            _emit_session_now(ls)

            if (demo_brief or request_demo or request_native_lab
                    or should_use_native_mafs(ls_subject, ls_title)
                    or should_use_native_physics(ls_subject, ls_title)
                    or should_use_native_chemistry(ls_subject, ls_title)):
                _attach_demo_or_native(
                    fallback_node_title=current_node["title"],
                    title=(demo_brief or {}).get("title") or ls_title,
                    brief=(demo_brief or {}).get("brief") or ls_title,
                    explanation_md=lesson_md,
                    img_url=image_data_url,
                    phase_name="teaching",
                )
    else:
        prior_turns = db.exec(
            select(LearningTurn.id, LearningTurn.role, LearningTurn.content_md, LearningTurn.widget_json)
            .where(LearningTurn.session_id == session_id)
            .order_by(LearningTurn.id.desc()).limit(10)
        ).all()
        recent_hist: list[dict] = []
        private_turns = set(db.exec(select(TurnCitation.turn_id).where(
            TurnCitation.user_id == user_id, TurnCitation.turn_id.in_([t.id for t in prior_turns]),
        )))
        for t in reversed(prior_turns):
            if t.id in private_turns:
                continue
            if t.role == "demo_artifact":
                dw = _safe_json(t.widget_json, {})
                dtitle = (dw or {}).get("title") or t.content_md[:60]
                recent_hist.append(
                    {
                        "role": "assistant",
                        "content": f"[已在右侧交互画板展示作品「{dtitle}」；若用户提出修改建议，请直接输出更新后的完整 html 代码块]",
                    }
                )
            else:
                recent_hist.append(
                    {"role": t.role if t.role in {"user", "assistant"} else "assistant", "content": t.content_md}
                )
        current_node_id = str(current_node.get("id") or "n1")
        transfer_for_current = transfer_verified_this_turn and (answered_node_id == current_node_id)
        has_transfer_pass = transfer_for_current or db.exec(select(LearningEvidence.id).where(
            LearningEvidence.session_id == session_id,
            LearningEvidence.node_id == current_node_id,
            LearningEvidence.stage == "transfer",
            LearningEvidence.is_verified.is_(True),
        ).limit(1)).first() is not None
        # The history, prompt and evidence check above contain only plain values.
        db.rollback()
        has_structured = answer is not None or bool(obs_clean)
        emit("status", {
            "stage": "thinking",
            "label": "正在整理思路…",
            "detail": current_node["title"],
        })
        reply_md, next_widget, demo_brief, advance, mode = generate_teacher_next_step(
            cfg,
            topic=ls_title,
            subject=ls_subject,
            prov_name=prov_name,
            plan=plan,
            current_node=current_node,
            next_node=next_node,
            learner_input=learner_summary or ("请识别我粘贴的图片并精准讲解" if image_data_url else "请为我动态演示这一步的变化过程"),
            recent_history=recent_hist,
            source_excerpt=excerpt,
            personal_context=personal.prompt,
            request_demo=request_demo or request_native_lab,
            has_structured_answer=has_structured,
            allow_offline_fallback=allow_offline_fallback,
            image_data_url=image_data_url,
            on_event=emit,
            cancel_event=cancel_event,
        )
        if _cancelled():
            return _finish()
        inline_widget = (
            demo_brief.get("_inline_widget")
            if isinstance(demo_brief, dict) and "_inline_widget" in demo_brief
            else None
        )
        if inline_widget is not None:
            demo_brief = None
        usage.add_completion(reply_md)

        # Guardrail: after student observes/explains, gate mastery promotion behind a transfer check.
        if answered_role == "explain" and not has_transfer_pass:
            # Inject an independent transfer quiz before certifying mastery
            next_widget = _build_transfer_quiz(
                current_node["title"],
                ls_subject,
                ls_title,
                cfg=cfg,
                context_md=f"{reply_md}\n\n{excerpt[:1000]}".strip(),
                node_id=current_node_id,
            )
            advance = False
        elif obs_clean and (not next_widget or next_widget.get("kind") != "explain"):
            # After observing the lab, prompt the student to explain in their own words
            next_widget = {
                "kind": "explain",
                "node_id": current_node_id,
                "node_title": current_node.get("title") or ls_title,
                "prompt": f"对照你的实验读数（{obs_clean[:80]}），用自己的话说说：这与你的初始预测一致还是相反？背后是哪一条数学/物理规律主导的？",
            }
            advance = False

        ls = _claim_reply(turn_version, last_turn_id=last_turn_id)
        if ls is None:
            return _finish()
        if vault_pin and not (learner_summary or image_data_url):
            ls.pinned_vault_item_id, ls.pinned_vault_chunk_id = vault_pin

        # If a previously unanswered transfer quiz for an EARLIER node was just passed,
        # promote ONLY that bound node on the plan (never contaminate current_node).
        if transfer_verified_this_turn and answered_node_id and answered_node_id != current_node_id and nodes:
            bound_idx = next((i for i, n in enumerate(nodes) if n.get("id") == answered_node_id), None)
            if bound_idx is not None:
                nodes[bound_idx]["status"] = "mastered"
                plan["nodes"] = nodes
                ls.plan_json = json.dumps(plan, ensure_ascii=False)

        if (advance or transfer_for_current) and nodes:
            nodes[cur_idx]["status"] = "mastered" if has_transfer_pass else "current"
            if has_transfer_pass:
                apply_evidence_to_graph(
                    db,
                    session=ls,
                    user_id=user_id,
                    node_id=current_node_id,
                    node_title=current_node["title"],
                    transfer_passed=True,
                    source_turn_id=answered_turn_id,
                )
                if next_node is not None:
                    nodes[cur_idx + 1]["status"] = "current"
                    ls.current_node_id = next_node["id"]
                else:
                    ls.phase = "completed"
            elif advance and next_node is not None and not answered_role:
                # P0 Integrity: Moving on without verified transfer marks the node `skipped`, NEVER `mastered`
                nodes[cur_idx]["status"] = "skipped"
                nodes[cur_idx + 1]["status"] = "current"
                ls.current_node_id = next_node["id"]
            plan["nodes"] = nodes
            ls.plan_json = json.dumps(plan, ensure_ascii=False)

        if isinstance(next_widget, dict):
            active_node = next((n for n in nodes if n.get("id") == ls.current_node_id), current_node)
            raw_nw_nid = str(next_widget.get("node_id") or "").strip()
            matched_nw_node = next((n for n in nodes if n.get("id") == raw_nw_nid), None) if raw_nw_nid else None
            bind_node = matched_nw_node or active_node
            next_widget = _bind_widget_node(
                next_widget,
                node_id=str(bind_node.get("id") or current_node_id),
                node_title=str(bind_node.get("title") or ls.title),
                shuffle_options=(mode == "offline_fallback" and next_widget.get("role") != "transfer"),
            )

        candidate = None
        if (answered_role == "transfer" and not answered_is_fallback_template) or (advance and has_transfer_pass):
            mem_node_id = (answered_node_id if answered_role == "transfer" else current_node_id) or current_node_id
            mem_node_title = (
                answered_node_title
                if answered_role == "transfer" and answered_node_title
                else (current_node.get("title") or ls.title)
            )
            passed = transfer_verified_this_turn if answered_role == "transfer" else has_transfer_pass
            result = "已通过本次迁移检验，可换一道题验证。" if passed else "本次迁移检验未通过，复习时先核对适用条件。"
            candidate = propose(
                db, user_id, key=f"transfer:{session_id}:{mem_node_id}:{passed}",
                subject=ls.subject, concept=mem_node_title, kind="strength" if passed else "strategy",
                content=f"「{mem_node_title}」{result}", refs=[
                    dict(kind="session", id=str(session_id), label=ls.title),
                    dict(kind="turn", id=str(answered_turn_id), label="迁移检验"),
                ] if answered_turn_id else [dict(kind="session", id=str(session_id), label=ls.title)],
            )
        db.add(
            LearningTurn(
                session_id=session_id,
                role="assistant",
                phase=ls.phase,
                content_md=reply_md,
                widget_json=json.dumps(next_widget, ensure_ascii=False) if next_widget else "",
                usage_json=json.dumps(usage.snapshot(), ensure_ascii=False),
                mode=mode,
            )
        )
        if inline_widget is not None:
            usage.record_tool("inline-artifact")
            db.add(
                LearningTurn(
                    session_id=session_id,
                    role="demo_artifact",
                    phase=ls.phase,
                    content_md=f"已实时绘制交互作品：**{inline_widget['title']}**",
                    widget_json=json.dumps(inline_widget, ensure_ascii=False),
                    usage_json=json.dumps(usage.snapshot(), ensure_ascii=False),
                    mode="inline_artifact",
                )
            )
        reply_phase = ls.phase
        should_extract = (has_transfer_pass or reply_phase == "completed") and ls.extracted_at is None
        if not _commit_reply(candidate, personal_ctx=personal):
            return _finish()
        _emit_session_now(ls)
        if inline_widget is None and (demo_brief or request_demo or request_native_lab):
            _attach_demo_or_native(
                fallback_node_title=current_node["title"],
                title=(demo_brief or {}).get("title") or current_node["title"],
                brief=(demo_brief or {}).get("brief") or f"{ls_title} {learner_summary}",
                explanation_md=reply_md,
                img_url=image_data_url,
                phase_name=reply_phase,
            )

        if request_video and not superseded and not _cancelled():
            usage.record_tool("explainer-video-director")
            emit("status", {
                "stage": "video",
                "label": "正在准备视频讲解…",
                "detail": ls_title,
            })
            try:
                vid_w = materialize_video_widget(
                    cfg,
                    subject=ls_subject,
                    problem_text=f"{ls_title}\n{learner_summary}".strip(),
                    solution_md=reply_md,
                    allow_offline_fallback=allow_offline_fallback,
                    image_data_url=image_data_url,
                )
                db.add(
                    LearningTurn(
                        session_id=session_id,
                        role="demo_artifact",
                        phase=reply_phase,
                        content_md=f"讲解视频已就绪：**{vid_w['title']}**",
                        widget_json=json.dumps(vid_w, ensure_ascii=False),
                        usage_json=json.dumps(usage.snapshot(), ensure_ascii=False),
                        mode=vid_w["artifact"]["engine_mode"],
                    )
                )
            except ValueError as exc:
                db.add(
                    LearningTurn(
                        session_id=session_id,
                        role="assistant",
                        phase=reply_phase,
                        content_md=f"分镜讲解视频未生成：{exc}",
                        mode="skill_notice",
                    )
                )
            _commit_extra()

        if (
            not _cancelled()
            and not superseded
            and mode not in {"unconfigured", "llm_error"}
            and should_extract
        ):
            usage.record_tool("knowledge-chain-extractor")
            emit("status", {
                "stage": "extract",
                "label": "已通过迁移练习，正在更新你的知识星图…",
            })
            teacher_text = db.exec(select(LearningTurn.content_md).where(
                LearningTurn.session_id == session_id, LearningTurn.role == "assistant",
                LearningTurn.phase == "teaching", LearningTurn.id < published_reply_id,
            ).order_by(LearningTurn.id)).all()
            prose = "\n\n".join([*teacher_text, reply_md])
            db.rollback()
            ext_res = run_extraction_pipeline(
                db,
                cfg,
                user_id=user_id,
                subject=ls_subject,
                cluster_label=ls_title,
                source_type="session",
                source_ref=f"session:{session_id}",
                prose_text=prose,
                commit=False,
            )
            ls.extracted_at = utc_now()
            db.add(ls)
            if ext_res.get("added_nodes", 0) > 0:
                db.add(
                    LearningTurn(
                        session_id=session_id,
                        role="assistant",
                        phase=reply_phase,
                        content_md=(
                            f"你的知识星图新增了 **{ext_res['added_nodes']} 个概念** "
                            f"和 **{ext_res['added_edges']} 条推理关系**。"
                        ),
                        usage_json=json.dumps(usage.snapshot(), ensure_ascii=False),
                        mode="knowledge-chain-extractor",
                    )
                )
            _commit_extra()

    return _finish()
