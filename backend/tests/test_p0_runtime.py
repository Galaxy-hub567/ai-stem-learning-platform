"""
P0 Engineering Sprint Integration Tests for Orrery v4:
  1. Chunked textbook retrieval past legacy [:3000] truncation + owner-scoping permission check.
  2. Single unified state machine parity between /respond and /stream (sequenced StreamBus + UsageTracker).
  3. 5-stage POE-T evidence guardrail: observe/explain keep node `learning`; ONLY passing `transfer`
     promotes personal Knowledge Graph node to `mastered` with turn provenance.
  4. Native Mafs stem_scene auto-dispatch for math derivative lessons + live POST /api/harness/verify-math.
"""
from __future__ import annotations

import json
import threading

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, select

from app.database import create_db_and_tables, engine
from app.main import app
from app.models import ExtractedConceptNode, LearningEvidence, LearningSession, LearningTurn, Textbook, User
from app.services.file_parser import chunk_text_with_provenance, retrieve_relevant_excerpts
from app.services.harness_runtime import load_grounded_textbook_context


create_db_and_tables()
client = TestClient(app)


def test_chunked_retrieval_finds_content_past_3000_chars():
    filler = "基础概念铺垫段落，涵盖常规代数恒等变形与坐标系定义。\n" * 160  # > 4000 chars
    assert len(filler) > 3500
    tail_secret = (
        "[第 14 页]\n"
        "核心压轴定理：洛必达法则与泰勒切线放缩在含参导数 f(x)=a*e^x-x^2 零点讨论中的临界分界值是 a_0 = 4/e^2。"
    )
    full_chapter = "[第 1 页]\n" + filler + "\n\n" + tail_secret

    chunks = chunk_text_with_provenance(full_chapter, chapter_label="第三章 导数及其应用")
    assert len(chunks) >= 4

    excerpt, citations = retrieve_relevant_excerpts(
        chapters=[{"title": "第三章 导数及其应用", "content": full_chapter}],
        raw_text=full_chapter,
        chapter_index=0,
        query="含参导数 f(x)=a*e^x-x^2 临界分界值 4/e^2",
    )
    assert "4/e^2" in excerpt
    assert any("P14" in c["page_hint"] for c in citations)


def test_private_textbook_access_scoping():
    with Session(engine) as db:
        owner = db.get(User, "u_teacher_demo") or db.exec(select(User)).first()
        assert owner is not None
        tb = Textbook(
            owner_id=owner.id,
            is_public=False,
            title="校本私有压轴讲义",
            subject="math",
            raw_text="[第 9 页]\n私有密卷核心结论：拉格朗日中值定理压轴应用。",
            chapters_json=json.dumps(
                [{"title": "私有压轴", "content": "[第 9 页]\n私有密卷核心结论：拉格朗日中值定理压轴应用。"}],
                ensure_ascii=False,
            ),
        )
        db.add(tb)
        db.commit()
        db.refresh(tb)
        assert tb.id is not None

        # Owner can read it
        own_excerpt, _ = load_grounded_textbook_context(
            db, user_id=owner.id, textbook_id=tb.id, chapter_index=0, query="拉格朗日中值定理"
        )
        assert "拉格朗日中值定理" in own_excerpt

        # Another user cannot read private textbook
        other_excerpt, other_cits = load_grounded_textbook_context(
            db, user_id="u_unauthorized_other", textbook_id=tb.id, chapter_index=0, query="拉格朗日中值定理"
        )
        assert other_excerpt == ""
        assert other_cits == []

        db.delete(tb)
        db.commit()


def _demo_headers() -> dict[str, str]:
    with Session(engine) as db:
        u = db.exec(select(User).where(User.role == "student")).first() or db.exec(select(User)).first()
        assert u is not None
        return {"X-User-Id": u.id}


@pytest.mark.parametrize("stop_at", ["demo", "video", "extract", None])
def test_stream_stop_preserves_reply_and_discards_unfinished_extras(monkeypatch, stop_at):
    from app.llm.providers import ResolvedLLMConfig
    from app.services import harness_engine, harness_runtime

    cancelled = threading.Event()
    stages = []

    def visit(stage):
        stages.append(stage)
        if stop_at == stage:
            cancelled.set()

    def demo(**kwargs):
        visit("demo")
        return {"title": "导数", "scene": {}}

    def video(*args, **kwargs):
        visit("video")
        return {"title": "讲解", "artifact": {"engine_mode": "test"}}

    def extract(*args, **kwargs):
        visit("extract")
        return {"nodes": [{"title": f"取消测试 {sid}", "slug": f"cancel-test-{sid}"}]}

    monkeypatch.setattr(harness_runtime, "generate_teacher_next_step",
                        lambda *args, **kwargs: ("已生成讲解", None, None, False, "live_llm"))
    monkeypatch.setattr(harness_runtime, "materialize_native_math_scene", demo)
    monkeypatch.setattr(harness_runtime, "materialize_video_widget", video)
    monkeypatch.setattr(harness_engine, "_llm_json", extract)
    uid = _demo_headers()["X-User-Id"]
    cfg = ResolvedLLMConfig(provider="none", model_name="mock", base_url="", api_key="",
                            temperature=0.3, source="unconfigured")
    with Session(engine) as db:
        lesson = LearningSession(user_id=uid, title="导数", subject="math", phase="completed")
        db.add(lesson)
        db.commit()
        sid = lesson.id
        harness_runtime.execute_harness_turn(
            db, session_id=sid, user_id=uid, province_code="GD", cfg=cfg,
            message="再讲一次", request_native_lab=True, request_video=True, cancel_event=cancelled,
        )

    with Session(engine) as db:
        turns = db.exec(select(LearningTurn).where(LearningTurn.session_id == sid).order_by(LearningTurn.id)).all()
        assert [t.role for t in turns[:2]] == ["user", "assistant"]
        expected = ["demo", "video", "extract"]
        completed = expected.index(stop_at) if stop_at else len(expected)
        assert stages == expected[:completed + 1]
        assert len(turns) == 2 + completed
        assert (db.get(LearningSession, sid).extracted_at is not None) == (stop_at is None)
        node = db.exec(select(ExtractedConceptNode).where(ExtractedConceptNode.slug == f"cancel-test-{sid}")).first()
        assert (node is not None) == (stop_at is None)


def test_verify_math_endpoint_and_unified_poet_loop(monkeypatch):
    from app.llm.providers import ResolvedLLMConfig
    import app.routers.harness as harness_router

    # Keep integration test deterministic & fast (<2s) without hitting external LLM APIs
    monkeypatch.setattr(
        harness_router,
        "get_effective_llm_config",
        lambda _db, _uid: ResolvedLLMConfig(
            provider="none",
            model_name="offline-test",
            base_url="",
            api_key="",
            temperature=0.3,
            source="unconfigured",
        ),
    )
    headers = _demo_headers()
    # 1. Verify math endpoint accepts valid formula and rejects deliberately wrong derivative
    r_ok = client.post(
        "/api/harness/verify-math",
        headers=headers,
        json={"expr": "x^3 - 3*x", "claimed_derivative": "3*x^2 - 3", "domain": [-4, 4]},
    )
    assert r_ok.status_code == 200
    d_ok = r_ok.json()
    assert d_ok["verified"] is True
    assert "不含题意建模" in d_ok["scope_notice"]

    r_bad = client.post(
        "/api/harness/verify-math",
        headers=headers,
        json={"expr": "x^3 - 3*x", "claimed_derivative": "2*x", "domain": [-4, 4]},
    )
    assert r_bad.status_code == 200
    assert r_bad.json()["verified"] is False

    # 2. Create math derivative session with defer_run=True and run via unified /stream
    r_create = client.post(
        "/api/harness/sessions",
        headers=headers,
        json={
            "topic": "含参函数 f(x)=a*e^x - x^2 的单调性与极值点讨论",
            "subject": "math",
            "skip_probe": True,
            "defer_run": True,
        },
    )
    assert r_create.status_code == 201
    sid = r_create.json()["id"]

    try:
        # Initial run via SSE stream -> must emit sequenced events, usage, and auto-attach verified native Mafs lab!
        with client.stream(
            "POST",
            f"/api/harness/sessions/{sid}/stream",
            headers=headers,
            json={"initial_run": True, "allow_offline_fallback": True},
        ) as resp:
            assert resp.status_code == 200
            raw_sse = "".join(resp.iter_text())
        assert "event: usage" in raw_sse
        assert "event: session" in raw_sse
        assert '"seq":' in raw_sse

        detail = client.get(f"/api/harness/sessions/{sid}", headers=headers).json()
        turns = detail["turns"]
        stem_turns = [t for t in turns if (t.get("widget") or {}).get("kind") == "stem_scene"]
        assert len(stem_turns) >= 1, "Math derivative lesson should auto-attach a verified native Mafs StemScene"
        scene = stem_turns[0]["widget"]["scene"]
        assert scene["kind"] == "mafs_function_lab"
        assert scene["verification"]["verified"] is True

        # 3. Record Observation (Observe stage) -> triggers Explain card, does NOT mark mastered yet!
        r_obs = client.post(
            f"/api/harness/sessions/{sid}/respond",
            headers=headers,
            json={
                "observation_summary": "将参数 a 从 1 调至 0.4 时，切线斜率在 x=0 附近由正转负并出现局部极大值",
                "allow_offline_fallback": True,
            },
        )
        assert r_obs.status_code == 200
        d_obs = r_obs.json()
        assert d_obs["evidence"]["stages_done"]["observe"] is True
        assert d_obs["evidence"]["transfer_passed"] is False
        explain_turns = [t for t in d_obs["turns"] if (t.get("widget") or {}).get("kind") == "explain"]
        assert len(explain_turns) >= 1

        # 4. Submit Explanation (Explain stage) -> MUST inject an independent Transfer quiz before mastery!
        explain_turn_id = explain_turns[-1]["id"]
        r_exp = client.post(
            f"/api/harness/sessions/{sid}/respond",
            headers=headers,
            json={
                "answer": {
                    "turn_id": explain_turn_id,
                    "text": "因为 f'(x)=a*e^x-2x，当 a 变小时 e^x 增长变慢，使导数变号产生极值点。",
                },
                "allow_offline_fallback": True,
            },
        )
        assert r_exp.status_code == 200
        d_exp = r_exp.json()
        assert d_exp["evidence"]["stages_done"]["explain"] is True
        assert d_exp["evidence"]["transfer_passed"] is False
        transfer_turns = [
            t for t in d_exp["turns"]
            if (t.get("widget") or {}).get("kind") == "quiz" and (t.get("widget") or {}).get("role") == "transfer"
        ]
        assert len(transfer_turns) >= 1, "Explain stage must gate mastery behind an independent transfer quiz"

        # 5. Pass a genuine (non-fallback) Transfer Quiz -> promotes evidence & personal Knowledge Graph node to mastered!
        t_turn = transfer_turns[-1]
        assert "correct_id" not in t_turn["widget"], "Unanswered quiz must not leak correct_id before submission"
        assert "explanation" not in t_turn["widget"], "Unanswered quiz must not leak explanation before submission"

        # Read server-side answer key from DB and clear offline fallback flag to verify real transfer mastery promotion
        with Session(engine) as db:
            db_turn = db.get(LearningTurn, t_turn["id"])
            assert db_turn is not None
            raw_widget = json.loads(db_turn.widget_json)
            correct_id = raw_widget["correct_id"]
            raw_widget["is_fallback_template"] = False
            db_turn.widget_json = json.dumps(raw_widget, ensure_ascii=False)
            db.add(db_turn)
            db.commit()

        r_tr = client.post(
            f"/api/harness/sessions/{sid}/respond",
            headers=headers,
            json={
                "answer": {
                    "turn_id": t_turn["id"],
                    "choice_id": correct_id,
                    "thinking": "重新求导令 f'(x)=0 分类讨论临界值",
                },
                "allow_offline_fallback": True,
            },
        )
        assert r_tr.status_code == 200
        d_tr = r_tr.json()
        assert d_tr["evidence"]["transfer_passed"] is True
        answered_tr = next(t for t in d_tr["turns"] if t["id"] == t_turn["id"])
        assert answered_tr["widget"]["correct_id"] == correct_id
        assert answered_tr["widget"]["explanation"]

        ev = client.get(f"/api/harness/sessions/{sid}/evidence", headers=headers).json()
        assert ev["transfer_passed"] is True
        assert ev["stages_done"]["observe"] is True
        assert ev["stages_done"]["explain"] is True
        assert ev["stages_done"]["transfer"] is True

        # Verify graph node was promoted to `mastered` with exact `#turn:` provenance
        with Session(engine) as db:
            mastered = db.exec(
                select(ExtractedConceptNode).where(
                    ExtractedConceptNode.source_ref.contains(f"session:{sid}#turn:")
                )
            ).all()
            assert len(mastered) >= 1
            assert any(n.mastery == "mastered" for n in mastered)
            for n in mastered:
                db.delete(n)
            db.commit()
    finally:
        # Clean up test session & evidence rows
        client.delete(f"/api/harness/sessions/{sid}", headers=headers)
