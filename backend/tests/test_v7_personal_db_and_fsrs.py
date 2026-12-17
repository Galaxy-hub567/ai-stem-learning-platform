from base64 import b64decode
from contextlib import closing
from datetime import datetime, timedelta, timezone
from hashlib import sha256
import json
import sqlite3
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from fsrs import Card, Rating, Scheduler
from sqlmodel import Session, create_engine, select

from app.config import settings
from app.database import _ensure_additive_columns, engine
from app.main import app
from app.models import (
    ChatGPTAccount, ExtractedConceptEdge, ExtractedConceptNode, Flashcard, FlashcardReviewLog,
    LearnerProfile, LearningEvent, LearningSession, LearningTurn, PersonalMemory, PersonalVaultChunk,
    PersonalVaultItem, Question, StudyNote, TurnCitation, User, UserLLMConfig, VaultChange, WrongQuestion,
)
from app.security import create_access_token
from app.services import (
    fsrs_service as fsrs, harness_runtime, personal_context_service, personal_vault_service as vault,
    vault_portability_service as portability,
)
from app.services.personal_context_service import build_personal_context, citations_for, persist_citations
from app.services.vault_index import user_dir


@pytest.fixture
def users():
    ids = ["student_" + uuid4().hex for _ in range(2)]
    with Session(engine) as db:
        for uid in ids:
            db.add(User(id=uid, username=uid, display_name="学习者", role="student", province_code="GD"))
        db.commit()
    return tuple(TestClient(app, headers={"X-User-Id": uid}) for uid in ids)


def uid(client):
    return client.headers["X-User-Id"]


def ok(response):
    assert response.is_success, response.text
    return response.json()


def wrong_for(client):
    with Session(engine) as db:
        q = db.exec(select(Question).where(Question.q_type == "mcq")).first()
        wrong = WrongQuestion(student_id=uid(client), question_id=q.id)
        db.add(wrong)
        db.commit()
        return wrong.id, q.answer


def test_additive_sqlite_keeps_legacy_due():
    local = create_engine("sqlite://")
    with local.begin() as conn:
        conn.exec_driver_sql("CREATE TABLE flashcards (id INTEGER PRIMARY KEY, due_at TEXT)")
        conn.exec_driver_sql("INSERT INTO flashcards VALUES (1, '2030-01-01')")
    for _ in range(2):
        _ensure_additive_columns(local)
    with local.connect() as conn:
        assert conn.exec_driver_sql("SELECT due_at, scheduler_version, fsrs_state, fsrs_stability FROM flashcards").one() == (
            "2030-01-01", "sm2", 0, None,
        )


def test_additive_upgrade_preserves_existing_memory_opt_outs_and_sessions():
    local = create_engine("sqlite://")
    with local.begin() as conn:
        conn.exec_driver_sql("CREATE TABLE learning_sessions (id INTEGER PRIMARY KEY)")
        conn.exec_driver_sql("INSERT INTO learning_sessions VALUES (1)")
        conn.exec_driver_sql("CREATE TABLE personal_memories (id TEXT PRIMARY KEY, user_id TEXT)")
        conn.exec_driver_sql("INSERT INTO personal_memories VALUES ('m1','a'),('m2','a'),('m3','b')")
        conn.exec_driver_sql("CREATE TABLE personal_vault_items (source_type TEXT, source_key TEXT, "
                             "user_id TEXT, allow_ai BOOLEAN, offline_allowed BOOLEAN)")
        conn.exec_driver_sql("INSERT INTO personal_vault_items VALUES ('personal_memory','m1','a',0,1),"
                             "('personal_memory','m2','a',1,0),('personal_memory','m3','a',0,0)")
    for _ in range(2):
        _ensure_additive_columns(local)
    with local.connect() as conn:
        assert conn.exec_driver_sql("SELECT allow_ai, offline_allowed FROM personal_memories ORDER BY id").all() == [
            (0, 1), (1, 0), (1, 1),
        ]
        assert conn.exec_driver_sql("SELECT pinned_vault_item_id, pinned_vault_chunk_id "
                                    "FROM learning_sessions").one() == (None, None)


def test_retention_curve():
    assert fsrs.compute_retrievability(1, 0) == 1
    assert fsrs.compute_retrievability(5, 5) == pytest.approx(0.9)
    assert fsrs.compute_retrievability(0.949919, 4) == pytest.approx(0.709284, abs=1e-6)
    curve = fsrs.build_retention_sparkline(3.5, 2)
    assert len(curve) == 7 and all(x > y for x, y in zip(curve, curve[1:]))
    assert fsrs.build_retention_sparkline(None) == []
    assert fsrs.compute_retrievability(-1, 0) is None


@pytest.mark.parametrize("first", [1, 2, 3, 4])
def test_schedule_matches_official_and_replays(first):
    now = datetime(2026, 1, 1, tzinfo=timezone.utc)
    scheduler = Scheduler(enable_fuzzing=False)
    ref = Card(card_id=1, due=now)
    card = Flashcard(id=1, user_id="test", front_md="正面", back_md="背面", due_at=now)
    with Session(engine, autoflush=False) as db:
        for i, rating in enumerate([first, 4, 1, 3, 2, 3, 4]):
            now += timedelta(days=2 if i >= 2 else 0)
            ref, _ = scheduler.review_card(ref, Rating(rating), now)
            fsrs.review(db, card, rating, now, str(i))
            assert (card.fsrs_state, card.fsrs_step, card.fsrs_stability, card.fsrs_difficulty, card.due_at) == (
                ref.state, ref.step, ref.stability, ref.difficulty, ref.due,
            )
        assert card.fsrs_lapses == 1


def test_card_owner_logs_and_retry(users):
    a, b = users
    card = ok(a.post("/api/flashcards", json=dict(front_md="什么是位移", back_md="位置的变化")))
    url = f"/api/flashcards/{card['id']}"
    assert b.get(url).status_code == 404
    assert card["retrievability"] is None and set(card["next_intervals"]) == set("1234")
    for _ in range(2):
        updated = ok(a.post(url + "/review", json=dict(rating=3, client_request_id="abc")))
        assert updated["fsrs_stability"] == 3.173 and updated["repetitions"] == 1
    with Session(engine) as db:
        assert len(db.exec(select(FlashcardReviewLog).where(FlashcardReviewLog.user_id == uid(a))).all()) == 1
        assert len(db.exec(select(LearningEvent).where(LearningEvent.user_id == uid(a))).all()) == 1


@pytest.mark.parametrize("second_front,second_back", [("概念对比\n第二张", "同一答案"), ("概念对比\n第一张", "另一答案")])
def test_due_queue_keeps_distinct_cards_with_shared_heading(users, second_front, second_back):
    a, _ = users
    cards = [ok(a.post("/api/flashcards", json=dict(front_md=front, back_md=back)))
             for front, back in [("概念对比\n第一张", "同一答案"), (second_front, second_back)]]
    queue = ok(a.get("/api/flashcards/due"))
    assert queue["stats"]["due_count"] == queue["stats"]["total_count"] == 2
    for key in ("due", "all_cards"):
        assert [c["id"] for c in queue[key]] == [c["id"] for c in cards]


def test_vault_fts_isolation_and_delta(users):
    a, b = users
    note = ok(a.post("/api/notes", json=dict(title="公式", content_md="导数与位移，合成氨 C₈H₈O₂")))
    for q in ("导数", "位移", "合成氨", "C8H8O2"):
        hit = ok(a.get("/api/vault/search", params={"q": q}))["hits"][0]
        assert "<mark>" in hit["snippet"]
        assert not ok(b.get("/api/vault/search", params={"q": q}))["hits"]
    assert (user_dir(uid(a)) / "index.sqlite").is_file()
    assert user_dir(uid(a)) != user_dir(uid(b))
    url = "/api/vault/items/" + hit["item_id"]
    assert b.get(url).status_code == b.get("/api/vault/chunks/" + hit["chunk_id"]).status_code == 404
    assert b.patch(url, json={"allow_ai": False}).status_code == b.delete(url).status_code == 404
    assert ok(a.get(url))["chunks"][0]["id"] == hit["chunk_id"]
    cursor = ok(a.get("/api/vault/changes"))["latest_seq"]
    ok(a.put(f"/api/notes/{note['id']}", json=dict(content_md="静摩擦力")))
    assert not ok(a.get("/api/vault/search?q=导数"))["hits"]
    assert ok(a.get("/api/vault/search?q=静摩擦力"))["hits"]
    ok(a.delete(f"/api/notes/{note['id']}"))
    assert not ok(a.get("/api/vault/search?q=静摩擦力"))["hits"]
    delta = ok(a.get(f"/api/vault/changes?since_seq={cursor}"))
    assert delta["deleted_ids"] == [hit["item_id"]] and not delta["upserted"]


def test_upload_metadata_permissions_and_hide_projection(users):
    a, b = users
    item = ok(a.post("/api/vault/upload", files={"file": ("原文.md", ("# 讲义\n" + "位移分析" * 500).encode())}))
    url = "/api/vault/items/" + item["id"]
    assert item["chunk_count"] > 1 and b.get(url + "/original").status_code == 404
    ok(a.patch(url, json=dict(allow_ai=False, offline_allowed=False)))
    assert not ok(a.get("/api/vault/search?q=位移"))["hits"][0]["allow_ai"]
    assert not ok(a.get("/api/vault/changes"))["upserted"]
    ok(a.delete(url))
    assert not ok(a.get("/api/vault/search?q=位移"))["hits"]
    note = ok(a.post("/api/notes", json=dict(title="新笔记", content_md="位移")))
    item = ok(a.get("/api/vault/items"))[0]
    ok(a.delete("/api/vault/items/" + item["id"]))
    assert not ok(a.get("/api/vault/items"))
    assert ok(a.get("/api/notes"))[0]["id"] == note["id"]


def test_wrong_attempts_and_consent(users):
    a, b = users
    wid, answer = wrong_for(a)
    url = f"/api/wrong-questions/{wid}/attempts"
    body = dict(selected_answer=answer, is_correct=True, revealed_before_submit=True)
    assert b.post(url, json=body).status_code == 404
    result = ok(a.post(url, json=body))
    assert not result["is_correct"] and result["valid_attempt_count"] == 0
    ok(a.patch("/api/personal/profile", json=dict(memory_suggestions_enabled=True)))
    for i in (1, 1, 2):
        result = ok(a.post(url, json=dict(selected_answer="错误", is_correct=True, client_request_id=str(i))))
        assert not result["is_correct"] and result["recent_wrong_count"] == i
    assert len(ok(a.get("/api/personal/memories"))["candidates"]) == 1
    for _ in range(2):
        result = ok(a.post(url, json=dict(selected_answer=answer, is_correct=True)))
    assert result["suggest_mastered"] and not result["mastered"]
    assert result["valid_attempt_count"] == 4 and result["recent_correct_count"] == 2


def test_context_consent_does_not_enable_wrong_question_suggestions(users):
    a, _ = users
    ok(a.patch("/api/personal/profile", json=dict(vault_context_enabled=True, memory_suggestions_enabled=False)))
    wid, _ = wrong_for(a)
    for attempt in range(1, 4):
        result = ok(a.post(f"/api/wrong-questions/{wid}/attempts",
                           json=dict(selected_answer="错误", is_correct=False, client_request_id=str(attempt))))
        assert result["recent_wrong_count"] == attempt and result["memory_candidate"] is None
    assert ok(a.get("/api/personal/memories"))["candidates"] == []


@pytest.mark.parametrize("suggest,revoke", [(False, False), (True, False), (True, True)])
def test_transfer_quiz_uses_only_suggestion_consent(users, monkeypatch, suggest, revoke):
    a, _ = users
    ok(a.patch("/api/personal/profile", json=dict(vault_context_enabled=not suggest, memory_suggestions_enabled=suggest)))
    lesson = ok(a.post("/api/harness/sessions", json=dict(topic="力学分析", defer_run=True, skip_probe=True)))
    with Session(engine) as db:
        quiz = LearningTurn(session_id=lesson["id"], role="assistant", phase="teaching",
                            widget_json=json.dumps(dict(kind="quiz", role="transfer", correct_id="a", question="练习题", is_fallback_template=False)))
        db.add(quiz)
        db.commit()
        answer = dict(turn_id=quiz.id, choice_id="b")

    def reply(cfg, **kwargs):
        if revoke:
            ok(a.patch("/api/personal/profile", json=dict(memory_suggestions_enabled=False)))
        return "检查条件。", None, None, False, "demo_engine"

    monkeypatch.setattr(harness_runtime, "generate_teacher_next_step", reply)
    out = ok(a.post(f"/api/harness/sessions/{lesson['id']}/respond", json=dict(answer=answer)))
    assert out["evidence"]["stages_done"]["transfer"]
    assert len(ok(a.get("/api/personal/memories"))["candidates"]) == int(suggest and not revoke)


def test_memory_permissions_survive_pause_and_resume(users):
    a, _ = users
    ok(a.patch("/api/personal/profile", json=dict(vault_context_enabled=True)))
    memory = ok(a.post("/api/personal/memories", json=dict(content="私密记忆先画受力图")))
    url = "/api/personal/memories/" + memory["id"]
    item, = ok(a.get("/api/vault/items?kind=memory"))
    item_url = "/api/vault/items/" + item["id"]
    ok(a.patch(item_url, json=dict(allow_ai=False)))
    ok(a.patch(item_url, json=dict(offline_allowed=False)))
    with Session(engine) as db:
        source = db.get(PersonalMemory, memory["id"])
        assert not source.allow_ai and not source.offline_allowed
    ok(a.patch(url, json=dict(status="paused")))
    assert ok(a.get("/api/vault/items?kind=memory")) == []
    assert ok(a.get("/api/vault/changes"))["memories"] == []
    ok(a.patch(url, json=dict(status="active")))
    restored, = ok(a.get("/api/vault/items?kind=memory"))
    assert restored["source_key"] == memory["id"] and restored["id"] != item["id"]
    assert not restored["allow_ai"] and not restored["offline_allowed"]
    assert ok(a.get("/api/vault/changes"))["memories"] == []
    lesson = ok(a.post("/api/harness/sessions", json=dict(topic="力学", defer_run=True)))
    with Session(engine) as db:
        ctx = build_personal_context(db, user_id=uid(a), session_id=lesson["id"], subject="physics", query="受力图")
        assert "学习偏好" in ctx.prompt and "私密记忆" not in ctx.prompt and not ctx.sources


def test_session_pin_precedes_search_and_never_uses_client_excerpt(users, monkeypatch):
    a, b = users
    text = "开头内容" + "弹性势能" * 380 + "选中的原文在第二段"
    doc = ok(a.post("/api/vault/excerpts", json=dict(title="讲义", text=text)))
    first, second = ok(a.get("/api/vault/items/" + doc["id"]))["chunks"][:2]
    assert "选中的原文" in second["text"] and "选中的原文" not in first["text"]
    other = ok(a.post("/api/vault/excerpts", json=dict(title="相关资料", text="弹性势能的其他例题")))
    private = ok(a.post("/api/vault/excerpts", json=dict(title="保密", text="不能引用", allow_ai=False)))
    ok(a.post("/api/personal/memories", json=dict(content="附加学习偏好")))
    ok(a.patch("/api/personal/profile", json=dict(vault_context_enabled=False)))
    create = dict(topic="独立话题", defer_run=True, skip_probe=True, vault_item_id=doc["id"],
                  vault_chunk_id=second["id"], vault_excerpt="伪造片段")
    url = "/api/harness/sessions"
    assert b.post(url, json=create).status_code == 404
    assert a.post(url, json={**create, "vault_item_id": other["id"]}).status_code == 404
    assert a.post(url, json=dict(topic="不能引用", vault_item_id=private["id"])).status_code == 404
    lesson = ok(a.post(url, json=create))
    params = dict(user_id=uid(a), session_id=lesson["id"], subject="physics", query="弹性势能")
    with Session(engine) as db:
        stored = db.get(LearningSession, lesson["id"])
        assert (stored.pinned_vault_item_id, stored.pinned_vault_chunk_id) == (doc["id"], second["id"])
        assert not build_personal_context(db, **params, enabled=False).prompt
        assert not build_personal_context(db, **params, pinned_vault_item_id=private["id"]).prompt
        assert not build_personal_context(db, **params, pinned_vault_item_id=other["id"],
                                          pinned_vault_chunk_id=second["id"]).prompt
        ctx = build_personal_context(db, **params)
        assert list(ctx.sources) == ["V1"] and ctx.sources["V1"]["chunk_id"] == second["id"]
        assert second["text"] in ctx.prompt and "[V1]" in ctx.prompt
        assert all(t not in ctx.prompt for t in ("伪造片段", "附加学习偏好", "其他例题", "开头内容"))

    prompts = []

    def reply(cfg, **kwargs):
        prompts.append(kwargs["personal_context"])
        return "根据 [V1] 和 [V2]。", "demo_engine", None

    monkeypatch.setattr(harness_runtime, "generate_direct_agent_reply", reply)
    route = f"{url}/{lesson['id']}"
    result = ok(a.post(route + "/respond", json=dict(initial_run=True)))
    assert prompts == [ctx.prompt]
    citation, = result["turns"][-1]["citations"]
    assert citation["chunk_id"] == second["id"] and citation["quote"] == second["text"][:260]
    ok(a.patch("/api/personal/profile", json=dict(vault_context_enabled=True)))
    with Session(engine) as db:
        ctx = build_personal_context(db, **params)
        assert ctx.sources["V1"]["chunk_id"] == second["id"] and ctx.sources["V2"]["item_id"] == other["id"]
        assert sum(ref["item_id"] == doc["id"] for ref in ctx.sources.values()) == 1
        assert "[M1]" in ctx.prompt and ctx.prompt.index("[V1]") < ctx.prompt.index("[V2]")
    ok(a.patch("/api/vault/items/" + doc["id"], json=dict(allow_ai=False)))
    assert ok(a.get(route))["turns"][-1]["citations"] == []
    with Session(engine) as db:
        revoked = build_personal_context(db, **params)
        assert all(ref["item_id"] != doc["id"] for ref in revoked.sources.values())
        assert "选中的原文" not in revoked.prompt


@pytest.mark.parametrize("revoke", ["disable", "delete"])
def test_initial_stream_with_global_vault_disabled_uses_only_manual_pin(users, monkeypatch, revoke):
    a, b = users
    ok(a.patch("/api/personal/profile", json=dict(vault_context_enabled=False)))
    ok(a.post("/api/personal/memories", json=dict(content="全局记忆", status="active")))
    ok(a.post("/api/vault/excerpts", json=dict(title="匹配标题", text="惯性定律的未选资料")))
    doc = ok(a.post("/api/vault/excerpts", json=dict(title="手动材料", allow_ai=True,
                                                    text="无关的第一段" + "甲" * 900 + "只选这一段")))
    first, pinned = ok(a.get("/api/vault/items/" + doc["id"]))["chunks"]
    assert "只选这一段" in pinned["text"] and "只选这一段" not in first["text"]
    session_url = "/api/harness/sessions"
    create = dict(topic="惯性定律", defer_run=True, skip_probe=True, use_personal_vault=True)
    control = ok(a.post(session_url, json=create))
    attached = dict(**create, vault_item_id=doc["id"], vault_chunk_id=pinned["id"])
    assert b.post(session_url, json=attached).status_code == 404
    lesson = ok(a.post(session_url, json=attached))
    url = f"{session_url}/{lesson['id']}"
    prompts = []

    def no_retrieval(*args, **kwargs):
        pytest.fail("Global retrieval must stay off for manual attachments")

    def reply(cfg, **kwargs):
        prompts.append(kwargs["personal_context"])
        return "由 [V1]、[V2] 和 [M1] 可知。", "demo_engine", None

    monkeypatch.setattr(personal_context_service, "search", no_retrieval)
    monkeypatch.setattr(personal_context_service, "_add_memories", no_retrieval)
    monkeypatch.setattr(harness_runtime, "generate_direct_agent_reply", reply)
    with Session(engine) as db:
        params = dict(user_id=uid(a), subject="physics", query="惯性定律", enabled=True)
        empty = build_personal_context(db, session_id=control["id"], **params)
        assert not empty.prompt and not empty.sources
        ctx = build_personal_context(db, session_id=lesson["id"], **params)
        assert list(ctx.sources) == ["V1"] and ctx.sources["V1"]["chunk_id"] == pinned["id"]
    response = a.post(url + "/stream", json=dict(initial_run=True, use_personal_vault=True))
    assert response.status_code == 200 and "event: error" not in response.text
    assert prompts == [ctx.prompt] and pinned["text"] in ctx.prompt and "[V1]" in ctx.prompt
    assert all(term not in ctx.prompt for term in ("全局记忆", "未选资料", "无关的第一段", "[M", "[V2]"))
    event, = [json.loads(s.split("data: ", 1)[1]) for s in response.text.split("\n\n")
              if s.startswith("event: citations\n")]
    citation, = event["citations"]
    assert citation["item_id"] == doc["id"] and citation["chunk_id"] == pinned["id"]
    assert citation["quote"] == pinned["text"][:260]
    assert ok(a.get(url))["turns"][-1]["citations"] == [citation]
    with Session(engine) as db:
        saved = db.exec(select(TurnCitation).where(TurnCitation.turn_id == event["turn_id"])).one()
        assert saved.marker == "V1" and saved.chunk_id == pinned["id"]
        assert citations_for(db, uid(b), [saved.turn_id]) == {}
        item_url = "/api/vault/items/" + doc["id"]
        if revoke == "disable":
            ok(a.patch(item_url, json=dict(allow_ai=False)))
        else:
            ok(a.delete(item_url))
        assert citations_for(db, uid(a), [saved.turn_id]) == {}
        denied = build_personal_context(db, session_id=lesson["id"], **params)
        assert not denied.prompt and not denied.sources
    assert ok(a.get(url))["turns"][-1]["citations"] == []
    assert a.post(session_url, json=attached).status_code == 404


@pytest.mark.parametrize("endpoint", ["respond", "stream"])
def test_turn_pin_validates_ownership_and_replaces_saved_passage(users, monkeypatch, endpoint):
    a, b = users
    ours = ok(a.post("/api/vault/excerpts", json=dict(title="甲", text="甲段原文")))
    theirs = ok(b.post("/api/vault/excerpts", json=dict(title="乙", text="乙段原文")))
    foreign, = ok(b.get("/api/vault/items/" + theirs["id"]))["chunks"]
    own, = ok(a.get("/api/vault/items/" + ours["id"]))["chunks"]
    lesson = ok(a.post("/api/harness/sessions", json=dict(topic="独立话题", defer_run=True, skip_probe=True)))
    route = f"/api/harness/sessions/{lesson['id']}/{endpoint}"
    assert a.post(route, json=dict(message="测试", use_personal_vault=True, vault_chunk_id=foreign["id"])).status_code == 404
    with Session(engine) as db:
        denied = build_personal_context(db, user_id=uid(a), session_id=lesson["id"], subject="physics",
                                        query="原文", enabled=True, pinned_vault_chunk_id=foreign["id"])
        assert not denied.prompt and not denied.sources
    prompts = []

    def reply(cfg, **kwargs):
        prompts.append(kwargs["personal_context"])
        return "采用 [V1]。", None, None, False, "demo_engine"

    monkeypatch.setattr(harness_runtime, "generate_teacher_next_step", reply)
    for pin in (dict(vault_chunk_id=own["id"]), dict(vault_item_id=ours["id"])):
        response = a.post(route, json=dict(message="举个例子", vault_excerpt="乙段原文", **pin))
        assert response.status_code == 200 and "event: error" not in response.text
        assert "[V1]" in prompts[-1] and "甲段原文" in prompts[-1] and "乙段原文" not in prompts[-1]
        with Session(engine) as db:
            stored = db.get(LearningSession, lesson["id"])
            assert stored.pinned_vault_item_id == ours["id"] and stored.pinned_vault_chunk_id == pin.get("vault_chunk_id")
            assert db.exec(select(TurnCitation).where(TurnCitation.user_id == uid(a))).all()[-1].chunk_id == own["id"]
    assert len(prompts) == 2


@pytest.mark.parametrize("prefix", ["", "讲义前言\n"])
def test_cross_page_chunk_preserves_range_in_citation(users, prefix):
    a, _ = users
    raw = (prefix + "[第 1 页]\n第一页内容\n\n[第 2 页]\n第二页内容").encode()
    doc = ok(a.post("/api/vault/upload", files={"file": ("跨页.txt", raw)}))
    chunk, = ok(a.get("/api/vault/items/" + doc["id"]))["chunks"]
    assert (chunk["page_start"], chunk["page_end"]) == (1, 2)
    for query in ("第一页", "第二页"):
        hit, = ok(a.get("/api/vault/search", params={"q": query}))["hits"]
        assert hit["chunk_id"] == chunk["id"] and hit["item_id"] == doc["id"]
        assert (hit["page_start"], hit["page_end"]) == (1, 2)
    lesson = ok(a.post("/api/harness/sessions", json=dict(topic="跨页内容", defer_run=True, vault_item_id=doc["id"])))
    with Session(engine) as db:
        ctx = build_personal_context(db, user_id=uid(a), session_id=lesson["id"], subject="physics", query="第二页")
        turn = LearningTurn(session_id=lesson["id"], role="assistant", content_md="参考 [V1]。")
        db.add(turn)
        db.flush()
        persist_citations(db, uid(a), turn, ctx)
        db.commit()
        citation, = citations_for(db, uid(a), [turn.id])[turn.id]
        assert citation["locator_label"] == "第 1–2 页"


def test_empty_and_real_plan(users):
    a, b = users
    url = "/api/study-plan/today"
    assert not ok(a.get(url))["has_real_history"] and not ok(a.get(url))["items"]
    ok(a.patch("/api/personal/profile", json=dict(daily_minutes=20, target_province_code="JS")))
    assert not ok(a.get(url))["has_real_history"]
    assert "江苏" in ok(a.get("/api/study-plan/path"))["province_name"]
    ok(a.post("/api/vault/excerpts", json=dict(title="力学", text="位移", subject="physics")))
    with Session(engine) as db:
        db.add(ExtractedConceptNode(user_id=uid(a), title="导数极值点偏移", subject="math", slug="derivative"))
        db.add(Flashcard(user_id=uid(a), front_md="数列", back_md="通项", subject="math",
                         fsrs_stability=2, fsrs_state=2, fsrs_difficulty=4, scheduler_version="fsrs5",
                         last_reviewed_at=datetime.now(timezone.utc) - timedelta(days=4)))
        db.commit()
    plan = ok(a.get(url))
    assert plan["has_real_history"] and len(plan["items"]) == 3 and plan["estimated_total_minutes"] <= 20
    card = next(i for i in plan["items"] if i["kind"] == "fsrs_review")
    assert len(card["sparkline"]) == 7 and card["retrievability"] < 0.9
    item = next(i for i in plan["items"] if i["kind"] == "concept_study")
    assert len(item["evidence"]) == 2 and item["retrievability"] is None
    path = "/api/study-plan/items/" + item["id"]
    assert b.post(path + "/start").status_code == 404
    route = ok(a.post(path + "/start"))["target_route"]
    assert route.startswith("/learn/") and ok(a.post(path + "/start"))["target_route"] == route
    ok(a.patch(path, json={"status": "deferred"}))
    assert item["id"] not in [i["id"] for i in ok(a.get(url))["items"]]


def preview(client, name, content):
    return ok(client.post("/api/vault/imports/preview", files={"file": (name, content)}))


def commit_url(report):
    return f"/api/vault/imports/{report['import_id']}/commit"


def export_bytes(client, fmt):
    backup = ok(client.post("/api/vault/exports", json={"format": fmt}))
    response = client.get(backup["download_url"])
    assert response.status_code == 200
    return backup["filename"], response.content


def without_permissions(name, raw, tmp_path, omitted):
    if name.endswith(".db"):
        path = tmp_path / name
        path.write_bytes(raw)
        with closing(sqlite3.connect(path)) as conn:
            for table, flags in omitted.items():
                for flag in flags:
                    conn.execute(f"ALTER TABLE {table} DROP COLUMN {flag}")
        return path.read_bytes()
    data = json.loads(raw)
    for table, flags in omitted.items():
        for row in data[table]:
            for flag in flags:
                del row[flag]
    return json.dumps(data).encode()


@pytest.mark.parametrize("fmt", ["db", "json"])
def test_legacy_import_missing_privacy_flags_fails_closed_for_every_source(users, tmp_path, fmt):
    a, b = users
    for client in users:
        ok(client.patch("/api/personal/profile", json=dict(vault_context_enabled=True, offline_mirror_enabled=True)))
    ok(a.post("/api/notes", json=dict(title="笔记", subject="physics", content_md="向心力笔记")))
    ok(a.post("/api/personal/memories", json=dict(content="向心力学习记忆", status="active")))
    ok(a.post("/api/flashcards", json=dict(subject="physics", front_md="向心力", back_md="向心力公式")))
    ok(a.post("/api/vault/excerpts", json=dict(title="摘录", text="向心力摘录")))
    ok(a.post("/api/vault/upload", files={"file": ("讲义.txt", "向心力原件".encode())}))
    with Session(engine) as db:
        db.add(ExtractedConceptNode(user_id=uid(a), slug="centripetal", subject="physics",
                                    title="向心力概念", statement="向心力命题"))
        db.commit()
    name, raw = export_bytes(a, fmt)
    tables = ("study_notes", "personal_memories", "flashcards", "concept_nodes", "vault_items")
    legacy = without_permissions(name, raw, tmp_path, dict.fromkeys(tables, ("allow_ai", "offline_allowed")))
    report = preview(b, name, legacy)
    assert report["valid"]
    warning, = report["warnings"]
    assert "逐项授权" in warning and "仅自留" in warning and "离线镜像" in warning
    assert ok(b.post(commit_url(report)))["imported"] == report["summary"]
    items = ok(b.get("/api/vault/items"))
    assert len(items) == 6 and {i["source_type"] for i in items} == {
        "study_note", "personal_memory", "flashcard", "concept_node", "upload", "excerpt",
    }
    assert all(i["allow_ai"] is False and i["offline_allowed"] is False for i in items)
    changes = ok(b.get("/api/vault/changes"))
    assert changes["profile"]["vault_context_enabled"] and changes["profile"]["offline_mirror_enabled"]
    assert changes["upserted"] == changes["memories"] == []
    hits = ok(b.get("/api/vault/search?q=向心力"))["hits"]
    assert {h["item_id"] for h in hits} == {i["id"] for i in items}
    lesson = ok(b.post("/api/harness/sessions", json=dict(topic="力学", defer_run=True)))
    with Session(engine) as db:
        memory = db.exec(select(PersonalMemory).where(PersonalMemory.user_id == uid(b))).one()
        assert memory.allow_ai is False and memory.offline_allowed is False
        ctx = build_personal_context(db, user_id=uid(b), session_id=lesson["id"], subject="physics",
                                     query="向心力", enabled=True)
        assert "学习偏好" in ctx.prompt and "向心力" not in ctx.prompt and not ctx.sources


@pytest.mark.parametrize("fmt", ["db", "json"])
def test_legacy_import_defaults_only_the_missing_permission(users, tmp_path, fmt):
    a, b = users
    ok(a.post("/api/notes", json=dict(title="笔记", content_md="离线授权保留")))
    ok(a.post("/api/vault/excerpts", json=dict(title="摘录", text="引用授权保留")))
    name, raw = export_bytes(a, fmt)
    legacy = without_permissions(name, raw, tmp_path, {"study_notes": ["allow_ai"], "vault_items": ["offline_allowed"]})
    report = preview(b, name, legacy)
    assert report["valid"] and len(report["warnings"]) == 1
    ok(b.post(commit_url(report)))
    assert {i["source_type"]: (i["allow_ai"], i["offline_allowed"]) for i in ok(b.get("/api/vault/items"))} == {
        "study_note": (False, True), "excerpt": (True, False),
    }


@pytest.mark.parametrize("fmt", ["db", "json"])
def test_mixed_legacy_rows_keep_explicit_permissions_in_the_same_table(users, tmp_path, fmt):
    a, b = users
    for title, ai, offline in [("旧条目", True, True), ("明确授权", True, False), ("明确拒绝", False, True)]:
        ok(a.post("/api/vault/excerpts", json=dict(title=title, text=title, allow_ai=ai, offline_allowed=offline)))
    name, raw = export_bytes(a, fmt)
    if fmt == "db":
        path = tmp_path / name
        path.write_bytes(raw)
        with closing(sqlite3.connect(path)) as conn, conn:
            conn.execute("UPDATE vault_items SET allow_ai=NULL, offline_allowed=NULL WHERE title='旧条目'")
        raw = path.read_bytes()
    else:
        data = json.loads(raw)
        legacy = next(i for i in data["vault_items"] if i["title"] == "旧条目")
        del legacy["allow_ai"], legacy["offline_allowed"]
        raw = json.dumps(data).encode()
    report = preview(b, name, raw)
    assert report["valid"] and len(report["warnings"]) == 1
    ok(b.post(commit_url(report)))
    assert {i["title"]: (i["allow_ai"], i["offline_allowed"]) for i in ok(b.get("/api/vault/items"))} == {
        "旧条目": (False, False), "明确授权": (True, False), "明确拒绝": (False, True),
    }


@pytest.mark.parametrize("fmt", ["db", "json"])
def test_restore_preserves_private_sources_and_disabled_account_consent(users, fmt):
    a, b = users
    flags = ("vault_context_enabled", "memory_suggestions_enabled", "offline_mirror_enabled")
    settings_patch = dict(teaching_style="proof_first", target_province_code="JS", daily_minutes=45,
                          target_exam_date="2027-06-07", timezone_name="UTC", subject_preferences={"physics": "力学"})
    ok(a.patch("/api/personal/profile", json={**dict.fromkeys(flags, True), **settings_patch}))
    ok(b.patch("/api/personal/profile", json=dict.fromkeys(flags, False)))
    ok(a.post("/api/notes", json=dict(title="仅自己保留", subject="physics", content_md="万有引力私密笔记")))
    ok(a.post("/api/personal/memories", json=dict(kind="goal", content="万有引力私密记忆")))
    ok(a.post("/api/flashcards", json=dict(subject="physics", front_md="万有引力私密卡片", back_md="引力公式")))
    ok(a.post("/api/vault/upload", files={"file": ("文档.txt", "万有引力私密文档".encode())}))
    with Session(engine) as db:
        db.add(ExtractedConceptNode(user_id=uid(a), slug="gravity", subject="physics",
                                    title="万有引力私密概念", statement="万有引力私密命题"))
        db.commit()
    for item in ok(a.get("/api/vault/items")):
        ok(a.patch("/api/vault/items/" + item["id"], json=dict(allow_ai=False, offline_allowed=item["kind"] == "concept")))
    ok(a.post("/api/notes", json=dict(title="公开例子", subject="physics", content_md="万有引力允许引用")))
    report = preview(b, *export_bytes(a, fmt))
    assert report["valid"] and not report["warnings"]
    ok(b.post(commit_url(report)))
    profile = ok(b.get("/api/personal/profile"))
    assert all(profile[name] is False for name in flags)
    assert all(profile[k] == v for k, v in settings_patch.items())
    ok(b.patch("/api/personal/profile", json={"vault_context_enabled": True}))
    restored = ok(b.get("/api/vault/items"))
    private = [i for i in restored if i["title"] != "公开例子"]
    assert len(private) == 5 and {i["kind"] for i in private} == {"note", "memory", "card", "concept", "document"}
    assert all(i["allow_ai"] is False and i["offline_allowed"] == (i["kind"] == "concept") for i in private)
    changes = ok(b.get("/api/vault/changes"))
    assert not changes["memories"]
    assert {i["id"] for i in changes["upserted"]} == {i["id"] for i in restored if i["offline_allowed"]}
    # Prove that all the matching text exists in the destination index before testing the AI filter.
    hits = ok(b.get("/api/vault/search?q=万有引力"))["hits"]
    assert {h["item_id"] for h in hits} == {i["id"] for i in restored}
    lesson = ok(b.post("/api/harness/sessions", json=dict(topic="力学", defer_run=True)))
    with Session(engine) as db:
        ctx = build_personal_context(db, user_id=uid(b), session_id=lesson["id"], subject="physics", query="万有引力")
        assert "允许引用" in ctx.prompt and "私密" not in ctx.prompt
        assert list(ctx.sources) == ["V1"]
        assert ctx.sources["V1"]["item_id"] == next(i["id"] for i in restored if i["title"] == "公开例子")


def test_restore_intersects_consent_and_preserves_paused_memory_flags(users):
    a, b = users
    ok(a.patch("/api/personal/profile", json=dict(vault_context_enabled=False, memory_suggestions_enabled=True)))
    ok(b.patch("/api/personal/profile", json=dict(vault_context_enabled=True, memory_suggestions_enabled=True,
                                                 offline_mirror_enabled=True)))
    memory = ok(a.post("/api/personal/memories", json=dict(content="暂停的私密记忆")))
    item, = ok(a.get("/api/vault/items"))
    ok(a.patch("/api/vault/items/" + item["id"], json=dict(allow_ai=False, offline_allowed=False)))
    ok(a.patch("/api/personal/memories/" + memory["id"], json=dict(status="paused")))
    ok(b.post(commit_url(preview(b, *export_bytes(a, "json")))))
    p = ok(b.get("/api/personal/profile"))
    assert p["memory_suggestions_enabled"] and not p["vault_context_enabled"] and not p["offline_mirror_enabled"]
    paused, = ok(b.get("/api/personal/memories"))["paused"]
    ok(b.patch("/api/personal/memories/" + paused["id"], json=dict(status="active")))
    restored, = ok(b.get("/api/vault/items"))
    assert not restored["allow_ai"] and not restored["offline_allowed"]


@pytest.mark.parametrize("fmt", ["db", "json"])
def test_original_file_round_trip_is_byte_exact_and_owner_scoped(users, fmt, tmp_path):
    a, b = users
    raw = b"\xef\xbb\xbf" + "  # 原文\r\n第二行\t \r\n".encode()
    name = "课堂讲义.md"
    item = ok(a.post("/api/vault/upload", files={"file": (name, raw, "text/markdown")}))
    backup, content = export_bytes(a, fmt)
    if fmt == "db":
        path = tmp_path / backup
        path.write_bytes(content)
        with closing(sqlite3.connect(path)) as conn:
            original, = conn.execute("SELECT item_id, filename, mime_type, sha256, data FROM vault_originals").fetchall()
    else:
        entry, = json.loads(content)["vault_originals"]
        original = (entry["item_id"], entry["filename"], entry["mime_type"], entry["sha256"],
                    b64decode(entry["data_b64"], validate=True))
    assert original == (item["id"], name, item["mime_type"], sha256(raw).hexdigest(), raw)
    report = preview(b, backup, content)
    assert report["valid"] and not report["warnings"]
    folder = user_dir(uid(b)) / "originals"
    assert not folder.exists()
    ok(b.post(commit_url(report)))
    restored, = ok(b.get("/api/vault/items?kind=document"))
    assert restored["id"] != item["id"] and restored["source_key"] != item["source_key"]
    assert restored["metadata"]["filename"] == name and restored["mime_type"] == item["mime_type"]
    url = "/api/vault/items/" + restored["id"] + "/original"
    response = b.get(url)
    assert response.status_code == 200 and response.content == raw
    assert a.get(url).status_code == 404
    merged = ok(b.post(commit_url(preview(b, backup, content))))
    assert merged["skipped"]["vault_items"] == 1
    assert list(folder.iterdir()) == [folder / (restored["source_key"] + ".md")]


@pytest.mark.parametrize("fmt", ["db", "json"])
def test_upload_is_not_deduplicated_against_an_identical_excerpt(users, fmt):
    a, b = users
    text = "相同的文本，独立的原始附件"
    raw = text.encode()
    ok(a.post("/api/vault/upload", files={"file": ("讲义.txt", raw)}))
    excerpt = ok(b.post("/api/vault/excerpts", json=dict(title="本地摘录", text=text, allow_ai=False)))
    report = preview(b, *export_bytes(a, fmt))
    assert report["valid"] and report["conflicts"] == []
    merged = ok(b.post(commit_url(report)))
    assert merged["imported"]["vault_items"] == 1 and merged["skipped"]["vault_items"] == 0
    items = ok(b.get("/api/vault/items"))
    assert len(items) == 2
    upload, = [i for i in items if i["source_type"] == "upload"]
    download = b.get("/api/vault/items/" + upload["id"] + "/original")
    assert download.status_code == 200 and download.content == raw
    assert b.get("/api/vault/items/" + excerpt["id"] + "/original").status_code == 404
    assert ok(b.get("/api/vault/items/" + excerpt["id"]))["allow_ai"] is False


@pytest.mark.parametrize("missing_key", [True, False])
def test_duplicate_upload_repairs_missing_original_without_replacing_local_item(users, missing_key):
    a, b = users
    raw = "旧备份的文本切片".encode()
    ok(a.post("/api/vault/upload", files={"file": ("原件.txt", raw)}))
    local = ok(b.post("/api/vault/upload", files={"file": ("本地.txt", raw)},
                      data=dict(title="本地标题", allow_ai=False, offline_allowed=False)))
    url = "/api/vault/items/" + local["id"]
    chunks = ok(b.get(url))["chunks"]
    report = preview(b, *export_bytes(a, "json"))
    assert report["valid"] and report["conflicts"][0]["resolution"] == "skip_duplicate"
    # Recheck the live file at commit, even when it was available during preview.
    with Session(engine) as db:
        item = db.get(PersonalVaultItem, local["id"])
        (user_dir(uid(b)) / "originals" / item.storage_key).unlink()
        if missing_key:
            item.storage_key = None
            db.commit()
    assert b.get(url + "/original").status_code == 404
    merged = ok(b.post(commit_url(report)))
    assert merged["skipped"]["vault_items"] == 1 and merged["imported"]["vault_items"] == 0
    restored, = ok(b.get("/api/vault/items"))
    assert restored["id"] == local["id"] and restored["title"] == "本地标题"
    assert restored["allow_ai"] is False and restored["offline_allowed"] is False
    assert ok(b.get(url))["chunks"] == chunks
    download = b.get(url + "/original")
    assert download.status_code == 200 and download.content == raw


@pytest.mark.parametrize("fmt", ["db", "json"])
def test_legacy_backup_warns_about_missing_original_and_restores_chunks(users, tmp_path, fmt):
    a, b = users
    ok(a.post("/api/notes", json=dict(title="旧笔记", content_md="旧格式")))
    ok(a.post("/api/vault/upload", files={"file": ("讲义.txt", "仍然有切片".encode())}))
    name, raw = export_bytes(a, fmt)
    if fmt == "db":
        path = tmp_path / name
        path.write_bytes(raw)
        with closing(sqlite3.connect(path)) as conn:
            conn.execute("DROP TABLE vault_originals")
            for table in ("study_notes", "personal_memories", "flashcards", "concept_nodes"):
                for flag in ("allow_ai", "offline_allowed"):
                    conn.execute(f"ALTER TABLE {table} DROP COLUMN {flag}")
        raw = path.read_bytes()
    else:
        data = json.loads(raw)
        del data["vault_originals"]
        for flag in ("allow_ai", "offline_allowed"):
            del data["study_notes"][0][flag]
        raw = json.dumps(data).encode()
    report = preview(b, name, raw)
    assert report["valid"] and any("原始附件" in w and "文本切片" in w for w in report["warnings"])
    assert sum("逐项授权" in w for w in report["warnings"]) == 1
    ok(b.post(commit_url(report)))
    note, = ok(b.get("/api/vault/items?kind=note"))
    assert note["allow_ai"] is False and note["offline_allowed"] is False
    item, = ok(b.get("/api/vault/items?kind=document"))
    assert item["allow_ai"] is True and item["offline_allowed"] is True
    url = "/api/vault/items/" + item["id"]
    assert ok(b.get(url))["chunks"][0]["text"] == "仍然有切片"
    assert b.get(url + "/original").status_code == 404


def test_import_rejects_invalid_originals_and_cleans_rollback(users, monkeypatch):
    a, b = users
    for name in ("甲.txt", "乙.txt"):
        ok(a.post("/api/vault/upload", files={"file": (name, name.encode())}))
    name, raw = export_bytes(a, "json")
    for change in (dict(sha256="0" * 64), dict(data_b64="%%%"), dict(item_id="missing"), dict(filename="../file.txt")):
        data = json.loads(raw)
        data["vault_originals"][0].update(change)
        assert not preview(b, name, json.dumps(data).encode())["valid"]
    report = preview(b, name, raw)
    folder = user_dir(uid(b)) / "originals"

    def fail_after_write(*args, **kwargs):
        assert len(list(folder.iterdir())) == 2
        raise RuntimeError("rollback originals")

    with monkeypatch.context() as patch:
        patch.setattr(vault, "sync_sources", fail_after_write)
        with pytest.raises(RuntimeError, match="rollback originals"):
            b.post(commit_url(report))
    assert not list(folder.iterdir()) and not ok(b.get("/api/vault/items"))
    assert ok(b.post(commit_url(report)))["imported"]["vault_items"] == 2
    assert {p.read_bytes() for p in folder.iterdir()} == {"甲.txt".encode(), "乙.txt".encode()}


@pytest.mark.parametrize("fmt", ["db", "json"])
def test_large_text_upload_round_trips_with_chunks_and_original(users, monkeypatch, fmt):
    a, b = users
    monkeypatch.setattr(settings, "max_upload_mb", 10)
    raw = b"0123456789abcdef" * (9 * 1024**2 // 16)
    upload = ok(a.post("/api/vault/upload", files={"file": ("large.txt", raw)}))
    assert upload["chunk_count"] > 1
    name, content = export_bytes(a, fmt)
    assert name.endswith(".orrery." + fmt) and 10 * 1024**2 < len(content) <= 64 * 1024**2
    response = b.post("/api/vault/imports/preview", files={"file": (name, content)})
    assert response.status_code == 200
    report = response.json()
    assert report["valid"] and not report["warnings"]
    committed = b.post(commit_url(report))
    assert committed.status_code == 200 and committed.json()["imported"]["vault_items"] == 1
    restored, = ok(b.get("/api/vault/items"))
    assert restored["chunk_count"] == upload["chunk_count"]
    download = b.get("/api/vault/items/" + restored["id"] + "/original")
    assert download.status_code == 200 and download.content == raw


@pytest.mark.parametrize("fmt", ["db", "json"])
def test_backup_limit_applies_to_each_original_independently(users, monkeypatch, fmt):
    a, b = users
    monkeypatch.setattr(settings, "max_upload_mb", 1)
    files = {"one.png": b"a" * 1024**2, "two.png": b"b" * 1024**2}
    for name, raw in files.items():
        ok(a.post("/api/vault/upload", files={"file": (name, raw)}))
    name, content = export_bytes(a, fmt)
    report = preview(b, name, content)
    assert report["valid"] and not report["warnings"]
    assert ok(b.post(commit_url(report)))["imported"]["vault_items"] == 2
    items = ok(b.get("/api/vault/items"))
    assert {item["title"] for item in items} == set(files)
    for item in items:
        download = b.get("/api/vault/items/" + item["id"] + "/original")
        assert download.status_code == 200 and download.content == files[item["title"]]


@pytest.mark.parametrize("fmt", ["db", "json"])
def test_backup_cannot_bypass_individual_upload_limit(users, monkeypatch, fmt):
    a, b = users
    # One byte over the limit still has the same base64 length as a legal 1 MiB file.
    raw = bytes(1024**2 + 1)
    monkeypatch.setattr(settings, "max_upload_mb", 2)
    ok(a.post("/api/vault/upload", files={"file": ("oversize.png", raw)}))
    name, content = export_bytes(a, fmt)
    monkeypatch.setattr(settings, "max_upload_mb", 1)
    assert b.post("/api/vault/upload", files={"file": ("oversize.png", raw)}).status_code == 413
    report = preview(b, name, content)
    assert not report["valid"] and b.post(commit_url(report)).status_code == 404
    assert not ok(b.get("/api/vault/items"))


@pytest.mark.parametrize("fmt", ["db", "json"])
def test_export_never_silently_discards_originals_to_fit_archive_limit(users, monkeypatch, fmt):
    a, _ = users
    raw = bytes(128 * 1024)
    ok(a.post("/api/vault/upload", files={"file": ("original.png", raw)}))
    # The raw file fits. Either container pushes the completed archive over the cap.
    monkeypatch.setattr(portability, "max_import_bytes", lambda: len(raw) + 1)
    assert a.post("/api/vault/exports", json={"format": fmt}).status_code == 413
    assert not list((user_dir(uid(a)) / "exports").iterdir())


def test_portable_sqlite_round_trip_isolation_fsrs_and_index(users, tmp_path):
    a, b = users
    profile = dict(teaching_style="proof_first", daily_minutes=45, target_province_code="JS",
                   timezone_name="UTC", target_exam_date="2027-06-07", subject_preferences={"math": "几何"},
                   vault_context_enabled=True, memory_suggestions_enabled=True, offline_mirror_enabled=True)
    ok(a.patch("/api/personal/profile", json=profile))
    note = ok(a.post("/api/notes", json=dict(title="运动学", content_md="斜抛运动的分解", tags=["力学"], pinned=True)))
    memory = ok(a.post("/api/personal/memories", json=dict(content="推导时先说明边界条件", kind="strategy")))
    card = ok(a.post("/api/flashcards", json=dict(front_md="速度如何定义", back_md="位移对时间的导数",
                                                  subject="physics", source_node_slug="velocity", hint_md="斜率")))
    for rating in (3, 2, 4, 1):
        reviewed = ok(a.post(f"/api/flashcards/{card['id']}/review", json={"rating": rating}))
    assert reviewed["fsrs_stability"] > 0 and reviewed["fsrs_lapses"] == 1
    upload = ok(a.post("/api/vault/upload", files={"file": ("讲义.md", "# 圆周运动\n向心加速度指向圆心".encode())}))
    original = ok(a.get("/api/vault/items/" + upload["id"]))["chunks"][0]
    ok(b.post("/api/notes", json=dict(title="other-student-private", content_md="other-student-text")))
    with Session(engine) as db:
        db.add_all([
            ExtractedConceptNode(user_id=uid(a), slug="velocity", title="速度", statement="位置的变化率"),
            ExtractedConceptNode(user_id=uid(a), slug="speed", title="速率", mastery="mastered"),
            ExtractedConceptEdge(user_id=uid(a), from_slug="velocity", to_slug="speed", chain_id="chain-1"),
            ExtractedConceptNode(user_id=uid(b), slug="private", title="other-student-node"),
            UserLLMConfig(user_id=uid(a), provider="custom", base_url="local", model_name="test", api_key="secret-llm-key"),
            ChatGPTAccount(user_id=uid(a), access_token="secret-oauth-token", refresh_token="secret-refresh-token"),
        ])
        db.get(User, uid(a)).password_hash = "secret-password-hash"
        db.commit()
    a.headers["Authorization"] = "Bearer " + create_access_token(uid(a), "student")
    backup = ok(a.post("/api/vault/exports", json={"format": "db"}))
    assert backup["format"] == "db" and backup["filename"].endswith(".orrery.db")
    assert b.get(backup["download_url"]).status_code == 404
    download = a.get(backup["download_url"])
    assert download.status_code == 200 and download.headers["cache-control"] == "private, no-store"
    assert download.headers["content-type"] == "application/x-sqlite3"
    assert backup["filename"] in download.headers["content-disposition"]
    assert download.content.startswith(b"SQLite format 3") and len(download.content) == backup["size_bytes"]
    assert all(value not in download.content for value in (
        uid(a).encode(), uid(b).encode(), b"secret-", b"other-student-", b"password_hash", b"api_key", b"access_token",
    ))
    path = tmp_path / backup["filename"]
    path.write_bytes(download.content)
    with closing(sqlite3.connect(path)) as conn:
        assert conn.execute("PRAGMA integrity_check").fetchone() == ("ok",)
        assert conn.execute("PRAGMA user_version").fetchone() == (1,)
        assert conn.execute("PRAGMA foreign_key_check").fetchall() == []
        assert {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")} == {
            "orrery_meta", "learner_profile", "personal_memories", "study_notes", "flashcards",
            "flashcard_review_logs", "vault_items", "vault_chunks", "vault_originals", "concept_nodes", "concept_edges",
        }
        version, counts = conn.execute("SELECT schema_version, counts FROM orrery_meta").fetchone()
        assert version == "orrery_vault_v1" and json.loads(counts) == backup["counts"]
        assert conn.execute("SELECT source_type FROM vault_items").fetchall() == [("upload",)]
        assert conn.execute("SELECT text FROM vault_chunks").fetchone() == (original["text"],)
        assert conn.execute("SELECT count(*) FROM flashcard_review_logs").fetchone() == (4,)
        assert conn.execute("SELECT stability_after FROM flashcard_review_logs WHERE rating=1").fetchone() == (
            reviewed["fsrs_stability"],
        )

    report = preview(b, backup["filename"], download.content)
    assert report["valid"] and not report["conflicts"] and not report["warnings"]
    assert report["summary"] == backup["counts"] == dict(notes=1, memories=1, flashcards=1, review_logs=4,
                                                          vault_items=1, concept_nodes=2)
    assert len(ok(b.get("/api/notes"))) == 1  # Preview is read-only.
    result = ok(b.post(commit_url(report), json={"strategy": "merge"}))
    assert result["imported"] == report["summary"] and not any(result["skipped"].values())
    assert b.post(commit_url(report)).status_code == 404
    # Check FTS before any search or vault read can repair a stale cursor.
    with closing(sqlite3.connect(user_dir(uid(b)) / "index.sqlite")) as index:
        assert index.execute("SELECT count(*) FROM vault_fts WHERE vault_fts MATCH '向心'").fetchone() == (1,)
        cursor = index.execute("PRAGMA user_version").fetchone()[0]
    with Session(engine) as db:
        assert cursor == db.exec(select(VaultChange.seq).where(VaultChange.user_id == uid(b))
                                 .order_by(VaultChange.seq.desc())).first()
        dest = db.exec(select(Flashcard).where(Flashcard.user_id == uid(b))).one()
        assert dest.id != card["id"]
        dest_card = ok(b.get(f"/api/flashcards/{dest.id}"))
        for field in ("scheduler_version", "fsrs_state", "fsrs_step", "fsrs_stability", "fsrs_difficulty",
                      "fsrs_lapses", "due_at", "last_reviewed_at", "repetitions", "interval_days", "ease_factor",
                      "front_md", "back_md", "hint_md", "source_node_slug"):
            assert dest_card[field] == reviewed[field]
        logs = db.exec(select(FlashcardReviewLog).where(FlashcardReviewLog.user_id == uid(b))
                       .order_by(FlashcardReviewLog.reviewed_at)).all()
        assert [log.rating for log in logs] == [3, 2, 4, 1]
        originals = db.exec(select(FlashcardReviewLog).where(FlashcardReviewLog.user_id == uid(a))
                            .order_by(FlashcardReviewLog.reviewed_at)).all()
        for source, restored in zip(originals, logs, strict=True):
            assert restored.id != source.id and restored.card_id == dest.id
            assert json.loads(restored.after_state_json) == {**json.loads(source.after_state_json), "card_id": dest.id}
        assert json.loads(logs[-1].after_state_json)["stability"] == dest.fsrs_stability
        assert logs[-1].next_due_at == dest.due_at
        edge = db.exec(select(ExtractedConceptEdge).where(ExtractedConceptEdge.user_id == uid(b))).one()
        assert (edge.from_slug, edge.to_slug, edge.chain_id) == ("velocity", "speed", "chain-1")
        assert db.exec(select(ExtractedConceptNode).where(ExtractedConceptNode.user_id == uid(b),
                                                        ExtractedConceptNode.slug == "speed")).one().mastery == "mastered"
    restored_profile = ok(b.get("/api/personal/profile"))
    expected = dict(profile, vault_context_enabled=False, memory_suggestions_enabled=False, offline_mirror_enabled=False)
    assert restored_profile["user_id"] == uid(b) and all(restored_profile[k] == v for k, v in expected.items())
    restored_note = ok(b.get("/api/notes"))[0]
    assert restored_note["id"] != note["id"] and restored_note["tags"] == ["力学"] and restored_note["pinned"]
    restored_memory, = ok(b.get("/api/personal/memories"))["active"]
    assert restored_memory["id"] != memory["id"] and restored_memory["content"] == memory["content"]
    hit, = ok(b.get("/api/vault/search?q=向心加速度"))["hits"]
    assert hit["item_id"] != upload["id"] and hit["chunk_id"] != original["id"]
    assert ok(b.get("/api/vault/chunks/" + hit["chunk_id"]))["locator"] == original["locator"]
    assert ok(b.get("/api/vault/search?q=斜抛运动"))["hits"][0]["kind"] == "note"

    again = preview(b, "backup.sqlite", download.content)
    assert len(again["conflicts"]) == 6
    assert {c["entity"] for c in again["conflicts"]} == {"note", "memory", "flashcard", "vault_item", "concept_node"}
    assert all(c["resolution"] == "skip_duplicate" and c["title"] for c in again["conflicts"])
    merged = ok(b.post(commit_url(again)))
    assert not any(merged["imported"].values()) and merged["skipped"] == report["summary"]
    with Session(engine) as db:
        assert len(db.exec(select(FlashcardReviewLog).where(FlashcardReviewLog.user_id == uid(b))).all()) == 4
        assert len(db.exec(select(ExtractedConceptEdge).where(ExtractedConceptEdge.user_id == uid(b))).all()) == 1


def test_portable_json_formats_preview_ownership_and_permissions(users):
    a, b = users
    ok(a.post("/api/notes", json=dict(title="等差数列", content_md="首项与公差")))
    card = ok(a.post("/api/flashcards", json=dict(front_md="数列通项", back_md="首项加上公差的倍数")))
    reviewed = ok(a.post(f"/api/flashcards/{card['id']}/review", json=dict(rating=3)))
    ok(a.post("/api/personal/memories", json=dict(kind="goal", content="复习数列", status="paused")))
    metadata = {"edition": "甲", "settings": {"apiKey": "secret-key", "access_token": "secret-token", "theme": "dark"}}
    ok(a.post("/api/vault/excerpts", json=dict(title="数列实验", text="首项与公差", allow_ai=False,
                                                offline_allowed=False, metadata=metadata)))
    assert ok(a.post("/api/vault/exports"))["format"] == "db"
    assert ok(a.post("/api/vault/exports?format=json"))["format"] == "json"
    assert a.post("/api/vault/exports", json={"format": "xml"}).status_code == 422
    backup = ok(a.post("/api/vault/exports", json={"format": "json"}))
    response = a.get(backup["download_url"])
    assert response.headers["content-type"] == "application/json"
    assert response.headers["cache-control"] == "private, no-store"
    assert backup["filename"].endswith(".orrery.json") and "等差数列" in response.content.decode("utf-8")
    data = ok(response)
    assert data["orrery_meta"]["schema_version"] == "orrery_vault_v1"
    assert data["orrery_meta"]["format"] == "json"
    assert "user_id" not in response.text and "storage_key" not in response.text
    assert "secret-" not in response.text
    assert data["vault_items"][0]["metadata"] == {"edition": "甲", "settings": {"theme": "dark"}}
    assert data["flashcard_review_logs"][0]["stability_after"] == reviewed["fsrs_stability"]
    report = preview(b, backup["filename"], response.content)
    assert report["valid"] and report["format"] == "json"
    assert a.post(commit_url(report)).status_code == 404
    assert b.post(commit_url(report), json={"strategy": "replace"}).status_code == 422
    assert ok(b.post(commit_url(report)))["imported"] == report["summary"]
    assert b.post(commit_url(report)).status_code == 404
    assert ok(b.get("/api/notes"))[0]["content_md"] == "首项与公差"
    assert ok(b.get("/api/personal/memories"))["paused"][0]["content"] == "复习数列"
    dest, = ok(b.get("/api/flashcards/due"))["all_cards"]
    assert dest["fsrs_step"] == 1 and dest["fsrs_stability"] == reviewed["fsrs_stability"]
    ok(b.post(f"/api/flashcards/{dest['id']}/review", json={"rating": 3}))
    item, = ok(b.get("/api/vault/items?kind=textbook_excerpt"))
    assert item["metadata"] == data["vault_items"][0]["metadata"] and not item["allow_ai"] and not item["offline_allowed"]
    assert item["id"] not in {i["id"] for i in ok(b.get("/api/vault/changes"))["upserted"]}


def test_portable_invalid_files_are_never_staged(users, tmp_path, monkeypatch):
    a, b = users
    assert a.get("/api/vault/exports/bad-id/download").status_code == 404
    assert a.post("/api/vault/imports/bad-id/commit").status_code == 404
    url = "/api/vault/imports/preview"
    monkeypatch.setattr(portability, "max_import_bytes", lambda: 1024**2)
    for name, raw, code in [("empty.db", b"", 400), ("large.json", b"x" * (1024**2 + 1), 413),
                            ("backup.zip", b"other", 415)]:
        assert b.post(url, files={"file": (name, raw)}).status_code == code
    backup = ok(a.post("/api/vault/exports"))
    path = tmp_path / "invalid.db"
    path.write_bytes(a.get(backup["download_url"]).content)
    with closing(sqlite3.connect(path)) as conn:
        conn.execute("DROP TABLE study_notes")
        conn.execute("CREATE VIEW study_notes AS SELECT 1 AS id")
    data = ok(a.get(ok(a.post("/api/vault/exports?format=json"))["download_url"]))
    data["vault_chunks"] = [dict(item_id="missing", ordinal=1, text="orphan", page_start=None,
                                 page_end=None, section_title=None, locator={})]
    for name, raw in [
        ("broken.orrery.db", b"not sqlite"), ("view.sqlite", path.read_bytes()), ("broken.orrery.json", b"{"),
        ("bad.json", b"[]"), ("version.json", b'{"orrery_meta":{"schema_version":"unknown"}}'),
        ("orphan.json", json.dumps(data).encode()),
    ]:
        report = preview(b, name, raw)
        assert not report["valid"] and report["warnings"] and report["summary"] == {} and report["conflicts"] == []
        assert b.post(commit_url(report)).status_code == 404
    assert not list((user_dir(uid(b)) / "imports").iterdir())


def test_portable_atomic_retry_rechecks_conflicts_and_filters_profile(users, monkeypatch):
    a, b = users
    note = dict(title="圆的方程", content_md="配方法")
    ok(a.post("/api/notes", json=note))
    ok(a.post("/api/vault/excerpts", json=dict(title="辅助线", text="作半径的垂线")))
    data = ok(a.get(ok(a.post("/api/vault/exports?format=json"))["download_url"]))
    data["learner_profile"].update(user_id=uid(a), daily_minutes=0, teaching_style="invalid",
                                   target_province_code="XX", timezone_name="No/SuchZone", vault_context_enabled="yes",
                                   memory_suggestions_enabled=True)
    data["study_notes"][0]["user_id"] = uid(a)
    data["vault_items"][0]["storage_key"] = "not-an-original"
    data["orrery_meta"]["counts"]["notes"] = 123
    report = preview(b, "edited.json", json.dumps(data).encode())
    assert report["valid"] and report["warnings"] and report["summary"]["notes"] == 1 and not report["conflicts"]
    staged = user_dir(uid(b)) / "imports" / f"{report['import_id']}.staged.json"
    assert staged.is_file() and "storage_key" not in staged.read_text(encoding="utf-8")

    def fail_projection(db, user_id, **kwargs):
        assert user_id == uid(b) and not db.info.get("vault_import")
        assert db.exec(select(StudyNote).where(StudyNote.user_id == user_id)).one().title == note["title"]
        raise RuntimeError("projection failed")

    with monkeypatch.context() as patch:
        patch.setattr(vault, "sync_sources", fail_projection)
        with pytest.raises(RuntimeError, match="projection failed"):
            b.post(commit_url(report))
    assert staged.is_file()
    with Session(engine) as db:
        assert db.get(LearnerProfile, uid(b)) is None
        for model in (StudyNote, PersonalVaultItem, PersonalVaultChunk, VaultChange):
            assert not db.exec(select(model).where(model.user_id == uid(b))).first()
    ok(b.post("/api/notes", json=note))
    merged = ok(b.post(commit_url(report)))
    assert merged["skipped"]["notes"] == merged["imported"]["vault_items"] == 1
    assert not staged.exists() and len(ok(b.get("/api/notes"))) == 1
    profile = ok(b.get("/api/personal/profile"))
    assert profile["user_id"] == uid(b) and not profile["memory_suggestions_enabled"] and not profile["vault_context_enabled"]
    assert profile["daily_minutes"] is None and profile["target_province_code"] is None
    assert profile["timezone_name"] == "Asia/Shanghai" and profile["teaching_style"] == "balanced"
    with closing(sqlite3.connect(user_dir(uid(b)) / "index.sqlite")) as index:
        assert index.execute("SELECT count(*) FROM vault_fts WHERE vault_fts MATCH '垂线'").fetchone() == (1,)


@pytest.mark.parametrize("revoke", ["disable", "delete"])
def test_personal_context_and_citations_follow_consent(users, revoke):
    a, b = users
    memory = ok(a.post("/api/personal/memories", json=dict(content="先画受力图", kind="strategy", subject="physics")))
    ok(a.post("/api/personal/memories", json=dict(content="未确认偏好", status="candidate")))
    allowed = ok(a.post("/api/vault/excerpts", json=dict(title="弹簧", text="弹性势能与形变量有关", allow_ai=True)))
    ok(a.post("/api/vault/excerpts", json=dict(title="私密讲义", text="弹性势能私密例题", allow_ai=False)))
    ok(b.post("/api/vault/excerpts", json=dict(title="另一用户", text="弹性势能其他资料")))
    with Session(engine) as db:
        lesson = LearningSession(user_id=uid(a), title="力学", subject="physics")
        db.add(lesson)
        db.commit()
        params = dict(user_id=uid(a), session_id=lesson.id, subject="physics", query="弹性势能")
    ok(a.patch("/api/personal/profile", json=dict(vault_context_enabled=False)))
    with Session(engine) as db:
        context = build_personal_context(db, **params)
        assert context.prompt == "" and context.sources == {}
    ok(a.patch("/api/personal/profile", json=dict(vault_context_enabled=True)))
    with Session(engine) as db:
        context = build_personal_context(db, **params)
        assert set(context.sources) == {"M1", "V1"}
        assert context.sources["M1"]["memory_id"] == memory["id"]
        assert context.sources["V1"]["item_id"] == allowed["id"]
        assert all(term in context.prompt for term in ("[M1]", "先画受力图", "[V1]", "形变量"))
        assert all(term not in context.prompt for term in ("未确认偏好", "私密", "另一用户"))
        turn = LearningTurn(session_id=params["session_id"], role="assistant", content_md="参考 [V1] 和 [V99]。")
        db.add(turn)
        db.flush()
        persist_citations(db, uid(a), turn, context)
        db.commit()
        turn_id = turn.id
        assert db.exec(select(TurnCitation.marker).where(TurnCitation.turn_id == turn_id)).all() == ["V1"]
        citation, = citations_for(db, uid(a), [turn_id])[turn_id]
        assert citation["item_id"] == allowed["id"] and "形变量" in citation["quote"]
        assert citations_for(db, uid(b), [turn_id]) == {}
        # A live harness session can still hold the ORM row when another request revokes consent.
        cached_item = db.get(PersonalVaultItem, allowed["id"])
        assert cached_item.allow_ai
        url = "/api/vault/items/" + allowed["id"]
        if revoke == "disable":
            ok(a.patch(url, json={"allow_ai": False}))
        else:
            ok(a.delete(url))
        assert citations_for(db, uid(a), [turn_id]) == {}


def test_default_unlimited_large_file_upload_and_download(users):
    a, _ = users
    assert settings.max_upload_mb == 0
    assert portability.max_upload_bytes() is None
    assert portability.max_import_bytes() is None
    # Verify multi-tens-of-MB uploads (32 MiB) succeed without 413 and round-trip byte-for-byte.
    big_png = b"\x89PNG\r\n\x1a\n" + (b"\x5a" * (32 * 1024 * 1024))
    item = ok(a.post("/api/vault/upload", files={"file": ("large_board.png", big_png)}))
    assert item["metadata"]["size_bytes"] == len(big_png)
    downloaded = a.get(f"/api/vault/items/{item['id']}/original")
    assert downloaded.status_code == 200 and len(downloaded.content) == len(big_png)
    assert downloaded.content[:16] == big_png[:16] and downloaded.content[-16:] == big_png[-16:]
