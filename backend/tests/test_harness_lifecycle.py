"""Harness cancellation and connection lifetime with synthetic learners and models."""
import asyncio
from concurrent.futures import ThreadPoolExecutor
import json
from statistics import quantiles
import threading
from time import perf_counter
from types import SimpleNamespace

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
import pytest
from sqlalchemy import event
from sqlmodel import Session, create_engine, select

from app.database import create_db_and_tables, get_session
from app.llm import service
from app.llm.providers import ResolvedLLMConfig
from app.models import ExtractedConceptNode, LearningSession, LearningTurn, ProvinceProfile, User, utc_now
from app.routers import harness
from app.services import harness_engine, harness_runtime
from app.services.learning_evidence import TurnStreamBus


UID = "pool_student"
CFG = ResolvedLLMConfig(source="user_byok", provider="openai", model_name="synthetic",
                        base_url="", api_key="", temperature=0.3)
PLAN = {"lesson_md": "从方向开始。", "plan": {"nodes": [
    {"id": "one", "title": "方向"}, {"id": "two", "title": "合成"},
]}}


@pytest.mark.parametrize("stop", ["before", "between", "close", "complete"])
def test_provider_stream_releases_http_response(monkeypatch, stop):
    cancel = threading.Event()
    calls = []

    class Response:
        def __iter__(self):
            for text in ("first", "second"):
                yield SimpleNamespace(choices=[SimpleNamespace(delta=SimpleNamespace(content=text))])

        def close(self):
            calls.append("closed")

    def start(*args):
        calls.append("started")
        return Response()

    monkeypatch.setattr(service, "create_openai_client", lambda cfg: object())
    monkeypatch.setattr(service, "create_chat_completion_compat", start)
    stream = service.stream_events_with_llm(CFG, "test", "question", cancel_event=cancel)
    if stop == "before":
        cancel.set()
        assert list(stream) == [] and not calls
        return
    assert next(stream) == ("text", "first")
    if stop == "between":
        cancel.set()
        assert list(stream) == []
    elif stop == "close":
        stream.close()
    else:
        assert list(stream) == [("text", "second")]
    assert calls == ["started", "closed"]


@pytest.fixture
def single_connection(tmp_path, monkeypatch):
    engine = create_engine(f"sqlite:///{(tmp_path / 'pool.db').as_posix()}",
                           pool_size=1, max_overflow=0, pool_timeout=1,
                           connect_args={"check_same_thread": False})
    create_db_and_tables(engine)
    with Session(engine) as db:
        db.add(ProvinceProfile(code="GD", name="广东", exam_mode="3+1+2", textbook_version="人教版"))
        db.add(User(id=UID, username=UID, display_name="合成学生", role="student"))
        db.commit()
    monkeypatch.setattr(harness, "get_effective_llm_config", lambda *_: CFG)
    monkeypatch.setattr(harness_engine, "stream_events_with_llm", lambda *a, **kw: pytest.fail("unexpected model"))
    try:
        yield engine
    finally:
        engine.dispose()


def lesson(engine, phase="teaching", *, card=None):
    with Session(engine) as db:
        row = LearningSession(user_id=UID, title="向量相等的条件", subject="math", phase=phase)
        db.add(row)
        db.flush()
        sid = row.id
        db.add(LearningTurn(session_id=sid, role="user", phase=phase, content_md=row.title, mode="user"))
        if card:
            db.add(LearningTurn(session_id=sid, role="assistant", phase=phase,
                                widget_json=json.dumps(card), mode="live_llm"))
        db.commit()
        return sid


def execute(engine, sid, **kwargs):
    with Session(engine) as db:
        out, _ = harness_runtime.execute_harness_turn(
            db, session_id=sid, user_id=UID, province_code="GD", cfg=CFG, **kwargs,
        )
        assert not db.in_transaction()
        return out


def test_three_blocked_streams_leave_only_connection_available(single_connection, monkeypatch):
    engine = single_connection
    app = FastAPI()
    app.include_router(harness.router)

    def sessions():
        with Session(engine) as db:
            yield db

    app.dependency_overrides[get_session] = sessions
    ready, release = threading.Barrier(4), threading.Event()

    def stream(*args, **kwargs):
        ready.wait(timeout=10)
        assert release.wait(timeout=10)
        yield "text", json.dumps(PLAN)

    monkeypatch.setattr(harness_engine, "stream_events_with_llm", stream)
    requests = [
        (lesson(engine), {"initial_run": True}),
        (lesson(engine, "probing"), {"message": "方向相同"}),
        (lesson(engine), {"message": "能再解释一次吗"}),
    ]

    def post(sid, body):
        response = TestClient(app).post(f"/api/harness/sessions/{sid}/stream",
                                        headers={"X-User-Id": UID}, json=body)
        assert response.status_code == 200
        assert "event: error" not in response.text
        assert "event: session" in response.text and "event: done" in response.text

    with ThreadPoolExecutor(max_workers=3) as pool:
        tasks = [pool.submit(post, sid, body) for sid, body in requests]
        try:
            ready.wait(timeout=10)
            assert engine.pool.checkedout() == 0
            waits, latencies = [], []
            for _ in range(40):
                start = perf_counter()
                with Session(engine) as db:
                    db.connection()
                    waits.append((perf_counter() - start) * 1000)
                    assert db.get(User, UID).role == "student"
                latencies.append((perf_counter() - start) * 1000)
            print(f"40 queries, connection wait p95={quantiles(waits, n=20)[-1]:.3f}ms, "
                  f"query p95={quantiles(latencies, n=20)[-1]:.3f}ms")
        finally:
            release.set()
        for task in tasks:
            task.result(timeout=10)
    assert engine.pool.checkedout() == 0


@pytest.mark.parametrize("phase", ["probing", "teaching"])
@pytest.mark.parametrize("stop_at", ["delta", "flush"])
def test_answer_survives_stop_before_first_lesson_or_next_step(single_connection, monkeypatch, phase, stop_at):
    engine = single_connection
    sid = lesson(engine, phase, card={"kind": "quiz", "role": "probe", "correct_id": "b",
                                      "question": "两个向量方向相反，可以相等吗？"})
    with Session(engine) as db:
        qid = db.exec(select(LearningTurn.id).where(LearningTurn.role == "assistant")).one()
        version = db.get(LearningSession, sid).updated_at.isoformat()
    stop = threading.Event()
    reads, closed, signals = [], [], []

    def stream(*args, cancel_event=None, **kwargs):
        signals.append(cancel_event)
        assert engine.pool.checkedout() == 0
        try:
            payload = PLAN if phase == "probing" else {"reply_md": "接着看下一个例子。"}
            reads.append(1)
            yield "text", json.dumps(payload, ensure_ascii=False)
            reads.append(2)
            yield "text", " "
        finally:
            closed.append(True)

    def observe(env):
        if stop_at == "delta" and env["type"] == "delta":
            stop.set()

    if stop_at == "flush":
        monkeypatch.setattr(harness_runtime, "persist_citations", lambda *_: stop.set())
    monkeypatch.setattr(harness_engine, "stream_events_with_llm", stream)
    answer = {"turn_id": qid, "choice_id": "b", "thinking": "相反方向不行"}
    out = execute(engine, sid, answer=answer, bus=TurnStreamBus(sink=observe), cancel_event=stop)
    assert signals == [stop] and stop.is_set() and closed == [True]
    assert reads == ([1] if stop_at == "delta" else [1, 2])
    assert out["phase"] == phase and out["updated_at"] == version and not out["plan"].get("nodes")
    assert [t["role"] for t in out["turns"]] == ["user", "assistant", "user"]
    assert out["turns"][1]["widget"]["answered"]["is_correct"] is True
    assert answer["thinking"] in out["turns"][2]["content_md"]
    assert out["evidence"]["total_records"] == 1
    assert execute(engine, sid, answer=answer) == out


def test_sse_disconnect_signals_worker_and_returns_connection(single_connection, monkeypatch):
    engine = single_connection
    sid = lesson(engine, "probing")
    finished = threading.Event()
    stopped = []
    original = harness_runtime.execute_harness_turn

    def run(*args, **kwargs):
        try:
            return original(*args, **kwargs)
        finally:
            finished.set()

    def stream(*args, cancel_event=None, **kwargs):
        try:
            yield "text", '{"lesson_md":"开头'
            # The worker may already be in the next read when the client closes.
            cancel_event.wait(5)
        finally:
            stopped.append(cancel_event.is_set())

    async def disconnect():
        with Session(engine) as db:
            response = await harness.stream_session_response(
                sid, harness.SessionRespondRequest(message="我认为方向要相同"), user=db.get(User, UID), db=db,
            )
            assert not db.in_transaction()
            async for chunk in response.body_iterator:
                if chunk.startswith("event: delta"):
                    assert engine.pool.checkedout() == 0
                    await response.body_iterator.aclose()
                    break
            else:
                pytest.fail("no model delta")

    monkeypatch.setattr(harness, "execute_harness_turn", run)
    monkeypatch.setattr(harness_engine, "stream_events_with_llm", stream)
    asyncio.run(disconnect())
    assert finished.wait(5) and stopped == [True]
    assert engine.pool.checkedout() == 0
    with Session(engine) as db:
        assert db.exec(select(LearningTurn.role).where(LearningTurn.session_id == sid)).all() == ["user", "user"]


@pytest.mark.parametrize("phase", ["probing", "teaching"])
def test_late_generation_cannot_rewind_progress(single_connection, monkeypatch, phase):
    engine = single_connection
    sid = lesson(engine, phase)

    def stream(*args, **kwargs):
        with Session(engine) as db:
            row = db.get(LearningSession, sid)
            row.current_node_id = "other"
            row.phase = "completed"
            row.updated_at = harness_runtime._next_session_version(row.updated_at)
            db.commit()
        yield "text", json.dumps(PLAN)

    monkeypatch.setattr(harness_engine, "stream_events_with_llm", stream)
    out = execute(engine, sid, message="请说明依据")
    assert out["current_node_id"] == "other" and out["phase"] == "completed"
    assert [t["role"] for t in out["turns"]] == ["user", "user"]


@pytest.mark.parametrize("intervene", [False, True])
def test_extras_wait_without_a_connection_and_belong_to_their_reply(single_connection, monkeypatch, intervene):
    engine = single_connection
    sid = lesson(engine, "completed")
    stages = []

    def record(stage):
        stages.append((stage, engine.pool.checkedout()))

    def demo(*args, **kwargs):
        record("demo")
        if intervene:
            with Session(engine) as db:
                db.add(LearningTurn(session_id=sid, role="user", phase="completed", content_md="换一个例子"))
                db.commit()
        return {"title": "示例", "artifact": {"engine_mode": "mock"}}

    def video(*args, **kwargs):
        record("video")
        return {"title": "视频", "artifact": {"engine_mode": "mock"}}

    def extract(*args, **kwargs):
        record("graph")
        return {"nodes": [{"title": "向量"}]}

    monkeypatch.setattr(harness_runtime, "generate_teacher_next_step",
                        lambda *args, **kwargs: ("回答", None, None, False, "live_llm"))
    monkeypatch.setattr(harness_runtime, "materialize_demo_widget", demo)
    monkeypatch.setattr(harness_runtime, "materialize_video_widget", video)
    monkeypatch.setattr(harness_engine, "_llm_json", extract)
    out = execute(engine, sid, message="举例", request_demo=True, request_video=True, bus=TurnStreamBus())
    assert stages == ([("demo", 0)] if intervene else [("demo", 0), ("video", 0), ("graph", 0)])
    assert bool(out["extracted_at"]) == (not intervene)
    assert [t["role"] for t in out["turns"][3:]] == (
        ["user"] if intervene else ["demo_artifact", "demo_artifact", "assistant"]
    )


def test_transfer_quiz_does_not_hold_a_read_transaction(single_connection, monkeypatch):
    engine = single_connection
    sid = lesson(engine, card={"kind": "explain", "prompt": "请解释"})
    with Session(engine) as db:
        qid = db.exec(select(LearningTurn.id).where(LearningTurn.role == "assistant")).one()
    checked_out = []

    def quiz(*args, **kwargs):
        checked_out.append(engine.pool.checkedout())
        return '{"question":"迁移题"}'

    monkeypatch.setattr(harness_runtime, "generate_teacher_next_step",
                        lambda *args, **kwargs: ("回答", None, None, False, "live_llm"))
    monkeypatch.setattr(harness_runtime, "chat_tutor_with_llm", quiz)
    out = execute(engine, sid, answer={"turn_id": qid, "text": "向量要同时比较大小和方向"})
    assert checked_out == [0]
    assert out["turns"][-1]["widget"]["role"] == "transfer"


def test_list_limits_in_sql_and_orders_ties_by_id(single_connection):
    engine = single_connection
    timestamp = utc_now()
    loaded = []

    def track_load(db, row):
        if isinstance(row, LearningSession):
            loaded.append(row.id)

    with Session(engine) as db:
        db.add_all([LearningSession(user_id=UID, title=str(n), updated_at=timestamp) for n in range(45)])
        db.commit()
        event.listen(db, "loaded_as_persistent", track_load)
        sessions = harness.list_sessions(user=db.get(User, UID), db=db)
        assert loaded == list(range(45, 5, -1))
        assert [s["id"] for s in sessions] == loaded


@pytest.mark.parametrize("deleted", [False, True])
def test_manual_graph_extraction_releases_reads_and_publishes_atomically(single_connection, monkeypatch, deleted):
    engine = single_connection
    sid = lesson(engine)

    def extract(*args, **kwargs):
        assert engine.pool.checkedout() == 0
        if deleted:
            with Session(engine) as other:
                harness.delete_session(sid, user=other.get(User, UID), db=other)
        return {"nodes": [{"title": "向量"}]}

    monkeypatch.setattr(harness_engine, "_llm_json", extract)
    with Session(engine) as db:
        if deleted:
            with pytest.raises(HTTPException) as exc:
                harness.extract_session_to_graph(sid, user=db.get(User, UID), db=db)
            assert exc.value.status_code == 404
        else:
            result = harness.extract_session_to_graph(sid, user=db.get(User, UID), db=db)
            assert result["added_nodes"] == 1
    with Session(engine) as db:
        assert len(db.exec(select(ExtractedConceptNode)).all()) == (0 if deleted else 1)
        if not deleted:
            assert db.get(LearningSession, sid).extracted_at is not None
