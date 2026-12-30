"""A failed opening can be retried explicitly, without replaying a live lesson."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import subprocess
import sys
import threading
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, select

from app.database import _build_engine, create_db_and_tables, engine
from app.llm.providers import get_effective_llm_config
from app.main import app
from app.models import (
    LearningEvidence, LearningSession, LearningTurn, OpeningLease, ProvinceProfile, User, UserLLMConfig, utc_now,
)
from app.services import harness_engine, harness_runtime
from app.services.learning_evidence import TurnStreamBus


SESSIONS = "/api/harness/sessions"
TOPIC = "请给我一条学习路线，" + "详细说明向量的定义和运算。" * 18 + "最后联系图片中的原题。"
IMAGE = "data:image/png;base64,c3ludGhldGlj"
PLAN = {
    "lesson_md": "先确定向量的方向和长度。",
    "plan": {"nodes": [{"id": "dir", "title": "方向"}, {"id": "sum", "title": "合成"}]},
    "check_card": {"question": "方向相反的向量相等吗？", "options": ["是", "否"], "correct_id": "b"},
}
PROBE = {"intro_md": "先做一道题。", "probe": PLAN["check_card"]}


@pytest.fixture
def learner(monkeypatch):
    uid = "retry_" + uuid4().hex
    with Session(engine) as db:
        db.add(User(id=uid, username=uid, display_name="测试学员", role="student"))
        db.commit()
    # Never resolve or contact a real provider, even when running in a configured shell.
    from app.config import settings
    monkeypatch.setattr(settings, "llm_api_key", "")
    monkeypatch.setattr(settings, "llm_provider", "deepseek")
    monkeypatch.setattr(harness_engine, "_stream_demo_text", lambda *_: None)
    monkeypatch.setattr(harness_engine, "stream_events_with_llm", lambda *a, **kw: pytest.fail("unexpected call"))
    return TestClient(app, headers={"X-User-Id": uid})


def configure(client):
    with Session(engine) as db:
        db.add(UserLLMConfig(user_id=client.headers["X-User-Id"], provider="openai", model_name="synthetic",
                             api_key="synthetic", base_url="http://127.0.0.1:18524/v1"))
        db.commit()


def model(monkeypatch, *responses):
    calls = []
    pending = iter(responses)

    def stream(cfg, system, prompt, image_data_url=None, cancel_event=None):
        calls.append((system, prompt, image_data_url))
        response = next(pending, None)
        if response is None:
            pytest.fail("unexpected model replay")
        if callable(response):
            response = response(cancel_event)
        if response == 503:
            httpx.Response(503, request=httpx.Request("POST", cfg.base_url)).raise_for_status()
        yield "text", json.dumps(response, ensure_ascii=False) if isinstance(response, dict) else response

    monkeypatch.setattr(harness_engine, "stream_events_with_llm", stream)
    return calls


def create(client, **overrides):
    body = dict(topic=TOPIC, subject="math", mode="practice", image_data_url=IMAGE,
                skip_probe=True, defer_run=True)
    response = client.post(SESSIONS, json={**body, **overrides})
    assert response.status_code == 201, response.text
    return f"{SESSIONS}/{response.json()['id']}", response.json()


def initial(client, route, endpoint="respond", **overrides):
    response = client.post(f"{route}/{endpoint}", json={"initial_run": True, **overrides})
    assert response.status_code == 200, response.text
    if endpoint == "respond":
        return response.json()
    events = [chunk.split("\ndata: ", 1) for chunk in response.text.strip().split("\n\n")]
    assert events[-1][0] == "event: done" and "event: error" not in response.text
    payload = [json.loads(data) for name, data in events if name == "event: session"][-1]
    payload.pop("seq")
    payload.pop("elapsed_s")
    return payload


def failed(session, mode):
    opening, notice = session["turns"]
    assert opening["role"] == "user"
    assert (notice["role"], notice["mode"], notice["widget"]) == ("assistant", mode, None)
    assert session["phase"] in {"teaching", "probing"} and not session["current_node_id"]
    assert not session["plan"].get("nodes") and not session["plan"].get("edges")
    assert session["evidence"]["total_records"] == 0 and session["extracted_at"] is None


def test_503_recovery_uses_original_inputs_and_is_terminal(learner, monkeypatch):
    configure(learner)
    calls = model(monkeypatch, 503, 503, PLAN)
    route, created = create(learner)
    first = initial(learner, route, "stream")
    failed(first, "llm_error")
    assert "学习路线生成失败" in first["turns"][1]["content_md"]
    failed(initial(learner, route, allow_offline_fallback=True), "llm_error")
    result = initial(learner, route, "stream", message="改讲其他话题", image_data_url="data:image/png;base64,QQ==")
    assert result["id"] == created["id"] and result["mode"] == "practice" and result["phase"] == "teaching"
    assert result["turns"][0] == created["turns"][0]
    assert len(result["turns"]) == 2 and result["turns"][1]["mode"] == "live_llm"
    assert result["turns"][1]["content_md"] == PLAN["lesson_md"]
    assert result["turns"][1]["widget"]["node_id"] == result["current_node_id"] == "dir"
    assert "correct_id" not in result["turns"][1]["widget"]
    assert [n["id"] for n in result["plan"]["nodes"]] == ["dir", "sum"]
    assert initial(learner, route) == initial(learner, route, "stream") == learner.get(route).json() == result
    assert len(calls) == 3 and all(TOPIC in prompt and img == IMAGE for _, prompt, img in calls)
    with Session(engine) as db:
        assert db.exec(select(LearningSession.id).where(
            LearningSession.user_id == learner.headers["X-User-Id"])).all() == [created["id"]]


@pytest.mark.parametrize("probe", [True, False])
def test_configure_after_unavailable_preserves_probe_or_direct_mode(learner, monkeypatch, probe):
    route, first = create(learner, topic="", skip_probe=not probe, defer_run=False)
    failed(first, "unconfigured")
    assert first["phase"] == ("probing" if probe else "teaching")
    failed(initial(learner, route, allow_offline_fallback=True), "unconfigured")
    configure(learner)
    calls = model(monkeypatch, PROBE if probe else "这是图片中的解析。")
    result = initial(learner, route, "stream")
    opening, reply = result["turns"]
    assert opening == first["turns"][0] and result["phase"] == first["phase"]
    assert calls[0][2] == IMAGE and opening["content_md"] in calls[0][1]
    if probe:
        assert reply["widget"]["role"] == "probe" and "correct_id" not in reply["widget"]
    else:
        assert reply["widget"] is None and reply["content_md"] == "这是图片中的解析。"
    assert initial(learner, route) == result and len(calls) == 1


@pytest.mark.parametrize("bad_card", [
    {"correct_id": None},
    {"correct_id": "z"},
    {"correct_id": "a", "options": [{"id": "a", "label": "是"}, {"id": "A", "label": "否"}]},
    {"correct_id": "idk", "options": [{"id": "a", "label": "是"}, {"id": "idk", "label": "否"}]},
])
def test_ungradable_probe_can_be_retried_without_guessing_answer(learner, monkeypatch, bad_card):
    configure(learner)
    model(monkeypatch, {**PROBE, "probe": {**PROBE["probe"], **bad_card}}, PROBE)
    route, first = create(learner, topic="", skip_probe=False, defer_run=False)
    failed(first, "llm_error")
    result = initial(learner, route)
    assert len(result["turns"]) == 2
    assert result["turns"][1]["widget"]["role"] == "probe"


def test_invalid_optional_check_does_not_invalidate_lesson(learner, monkeypatch):
    configure(learner)
    model(monkeypatch, {**PLAN, "check_card": {**PLAN["check_card"], "correct_id": ""}})
    _, result = create(learner, defer_run=False)
    assert result["current_node_id"] == "dir"
    assert result["turns"][1]["content_md"] == PLAN["lesson_md"]
    assert result["turns"][1]["widget"] is None


@pytest.mark.parametrize("bad_plan", [
    {"nodes": []}, {"nodes": [{"title": "只有一步"}]}, {"nodes": "无效"},
    {"nodes": [{"id": "n1", "title": "甲"}, {"id": "n1", "title": "乙"}]},
])
def test_incomplete_plan_never_turns_into_a_local_course(learner, monkeypatch, bad_plan):
    configure(learner)
    model(monkeypatch, {**PLAN, "plan": bad_plan}, PLAN)
    route, first = create(learner, defer_run=False)
    failed(first, "llm_error")
    assert initial(learner, route)["current_node_id"] == "dir"


@pytest.mark.parametrize("state", ["follow_up", "evidence", "artifact", "widget", "completed", "plan"])
def test_replay_cannot_overwrite_progress(learner, state):
    route, first = create(learner, defer_run=False)
    failed(first, "unconfigured")
    sid = first["id"]
    if state == "follow_up":
        assert learner.post(route + "/respond", json={"message": "我想再问一个问题"}).is_success
    else:
        with Session(engine) as db:
            ls = db.get(LearningSession, sid)
            if state == "evidence":
                db.add(LearningEvidence(session_id=sid, user_id=ls.user_id, node_id="n1", stage="observe"))
            elif state == "artifact":
                db.add(LearningTurn(session_id=sid, role="demo_artifact", phase=ls.phase))
            elif state == "widget":
                db.get(LearningTurn, first["turns"][1]["id"]).widget_json = '{"kind":"explain"}'
            elif state == "completed":
                ls.phase = "completed"
            else:
                ls.plan_json = json.dumps(PLAN["plan"])
            db.commit()
    before = learner.get(route).json()
    configure(learner)
    assert initial(learner, route) == initial(learner, route, "stream") == before


def test_only_owner_can_retry(learner):
    route, first = create(learner, defer_run=False)
    for endpoint in ("respond", "stream"):
        for headers, expected in (({}, 401), ({"X-User-Id": "student_a"}, 404)):
            response = TestClient(app).post(f"{route}/{endpoint}", headers=headers, json={"initial_run": True})
            assert response.status_code == expected
    assert learner.get(route).json() == first


@pytest.mark.parametrize("kind", ["plan", "probe", "direct"])
def test_cancel_keeps_original_failure_and_releases_retry(learner, monkeypatch, kind):
    route, first = create(learner, topic=TOPIC if kind == "plan" else "向量定义",
                          skip_probe=kind != "probe", defer_run=False)
    configure(learner)
    cancelled = threading.Event()
    answer = {"plan": PLAN, "probe": PROBE, "direct": "向量有大小和方向。"}[kind]

    def stop(signal):
        assert signal is cancelled
        cancelled.set()
        return answer

    calls = model(monkeypatch, stop, answer)
    uid = learner.headers["X-User-Id"]
    with Session(engine) as db:
        out, _ = harness_runtime.execute_harness_turn(
            db, session_id=first["id"], user_id=uid, province_code="GD",
            cfg=get_effective_llm_config(db, uid), initial_run=True, cancel_event=cancelled,
        )
        assert cancelled.is_set() and out == first
    assert learner.get(route).json() == first
    assert initial(learner, route)["turns"][1]["mode"] != "unconfigured" and len(calls) == 2


@pytest.mark.parametrize("retry", [True, False])
def test_concurrent_stream_and_respond_generate_once(learner, monkeypatch, retry):
    route, first = create(learner, defer_run=not retry)
    configure(learner)
    entered, release = threading.Event(), threading.Event()

    def blocked(_signal):
        entered.set()
        assert release.wait(8)
        return PLAN

    calls = model(monkeypatch, blocked)
    with ThreadPoolExecutor(max_workers=2) as pool:
        owner = pool.submit(initial, learner, route, "stream")
        assert entered.wait(5)
        other = pool.submit(initial, learner, route)
        try:
            # The old failure or the deferred user turn stays visible during generation.
            assert learner.get(route).json() == first
        finally:
            release.set()
        assert owner.result(timeout=10) == other.result(timeout=10)
    current = learner.get(route).json()
    assert len(calls) == 1 and len(current["turns"]) == 2
    assert current["current_node_id"] == "dir" and len(current["plan"]["nodes"]) == 2


def test_late_result_does_not_overwrite_new_interaction(learner, monkeypatch):
    route, first = create(learner, defer_run=False)
    configure(learner)

    def during_generation(_signal):
        with Session(engine) as db:
            db.add(LearningTurn(session_id=first["id"], role="user", mode="user",
                                phase="teaching", content_md="另一个窗口中的追问"))
            db.commit()
        return PLAN

    model(monkeypatch, during_generation)
    result = initial(learner, route)
    assert result["turns"][:2] == first["turns"] and len(result["turns"]) == 3
    assert result["turns"][2]["content_md"] == "另一个窗口中的追问" and not result["plan"]["nodes"]


def test_cancel_at_commit_boundary_rolls_back_atomically(learner, monkeypatch):
    """Cancellation after DELETE/INSERT/FLUSH and before COMMIT restores the failed notice atomically."""
    route, first = create(learner, defer_run=False)
    failed(first, "unconfigured")
    configure(learner)
    cancelled = threading.Event()
    calls = model(monkeypatch, PLAN, PLAN)
    original_persist = harness_runtime.persist_citations

    def cancel_right_before_commit(db, uid, turn, context):
        original_persist(db, uid, turn, context)
        # At this point the session update, old notice DELETE, and new assistant INSERT are flushed.
        cancelled.set()

    monkeypatch.setattr(harness_runtime, "persist_citations", cancel_right_before_commit)
    uid = learner.headers["X-User-Id"]
    with Session(engine) as db:
        out, _ = harness_runtime.execute_harness_turn(
            db, session_id=first["id"], user_id=uid, province_code="GD",
            cfg=get_effective_llm_config(db, uid), initial_run=True, cancel_event=cancelled,
        )
    assert cancelled.is_set()
    assert out == first
    assert learner.get(route).json() == first

    # Restore persist_citations and verify the session is still cleanly retryable.
    monkeypatch.setattr(harness_runtime, "persist_citations", original_persist)
    recovered = initial(learner, route)
    assert len(calls) == 2
    assert len(recovered["turns"]) == 2
    assert recovered["turns"][0] == first["turns"][0]
    assert recovered["turns"][1]["mode"] == "live_llm"
    assert recovered["current_node_id"] == "dir"
    assert [n["id"] for n in recovered["plan"]["nodes"]] == ["dir", "sum"]


def test_timed_out_owner_cannot_publish_or_release_successor(learner, monkeypatch):
    route, original = create(learner)
    configure(learner)
    sid = original["id"]
    entered, replaced, finish = threading.Event(), threading.Event(), threading.Event()

    def stalled(_):
        entered.set()
        assert replaced.wait(8)
        return {**PLAN, "lesson_md": "过时结果"}

    def takeover(_):
        replaced.set()
        assert finish.wait(8)
        return PLAN

    calls = model(monkeypatch, stalled, takeover)
    with ThreadPoolExecutor(max_workers=2) as pool:
        old = pool.submit(initial, learner, route)
        assert entered.wait(5)
        with Session(engine) as db:
            lease = db.get(OpeningLease, sid)
            old_token = lease.token
            lease.expires_at = utc_now() - timedelta(seconds=1)
            db.commit()
        new = pool.submit(initial, learner, route)
        try:
            assert replaced.wait(5)
            assert old.result(timeout=5) == original
            with Session(engine) as db:
                assert db.get(OpeningLease, sid).token != old_token
        finally:
            finish.set()
        assert new.result(timeout=5)["turns"][1]["content_md"] == PLAN["lesson_md"]
    assert len(calls) == 2
    with Session(engine) as db:
        assert db.get(OpeningLease, sid) is None


def test_cancel_waiter_leaves_owner_running(learner, monkeypatch):
    route, original = create(learner)
    configure(learner)
    entered, finish, stop = threading.Event(), threading.Event(), threading.Event()

    def generate(_):
        entered.set()
        assert finish.wait(8)
        return PLAN

    def observe(env):
        if env["type"] == "status" and env["data"]["stage"] == "waiting":
            stop.set()

    calls = model(monkeypatch, generate)
    uid = learner.headers["X-User-Id"]
    with ThreadPoolExecutor(max_workers=1) as pool:
        owner = pool.submit(initial, learner, route)
        try:
            assert entered.wait(5)
            with Session(engine) as db:
                out, _ = harness_runtime.execute_harness_turn(
                    db, session_id=original["id"], user_id=uid, province_code="GD",
                    cfg=get_effective_llm_config(db, uid), initial_run=True, cancel_event=stop,
                    bus=TurnStreamBus(sink=observe),
                )
                assert out == original and stop.is_set() and not db.in_transaction()
                assert db.get(OpeningLease, original["id"]) is not None
        finally:
            finish.set()
        assert owner.result(timeout=5)["turns"][1]["content_md"] == PLAN["lesson_md"]
    assert len(calls) == 1


def test_cross_engine_concurrent_retries_commit_once_with_frozen_clock(tmp_path, monkeypatch):
    """Independent engines must share even a slow generation with an identical clock."""
    db_file = tmp_path / "mp_frozen_clock.db"
    db_url = f"sqlite:///{db_file.as_posix()}"
    e1 = _build_engine(db_url)
    e2 = _build_engine(db_url)
    create_db_and_tables(e1)

    frozen_ts = datetime(2026, 12, 29, 3, 0, 0, tzinfo=timezone.utc)
    monkeypatch.setattr(harness_runtime, "utc_now", lambda: frozen_ts)

    uid = "mp_clock_" + uuid4().hex
    with Session(e1) as db:
        db.add(ProvinceProfile(code="GD", name="广东", exam_mode="3+1+2", textbook_version="人教版"))
        db.flush()
        db.add(User(id=uid, username=uid, display_name="并发学员", role="student", province_code="GD"))
        db.flush()
        db.add(UserLLMConfig(user_id=uid, provider="openai", model_name="synthetic",
                             api_key="synthetic", base_url="http://127.0.0.1:18524/v1"))
        ls = LearningSession(
            user_id=uid, title=TOPIC[:180], subject="math", mode="practice", phase="teaching",
            created_at=frozen_ts, updated_at=frozen_ts,
        )
        db.add(ls)
        db.commit()
        db.refresh(ls)
        db.add(LearningTurn(session_id=ls.id, role="user", phase="teaching", content_md=TOPIC,
                            widget_json=json.dumps({"kind": "user_image", "image_data_url": IMAGE}), mode="user"))
        db.add(LearningTurn(session_id=ls.id, role="assistant", phase="teaching",
                            content_md="### 学习路线生成失败", widget_json="", mode="llm_error"))
        db.commit()
        sid = ls.id

    waiting = threading.Event()
    calls = []

    def concurrent_stream(cfg, system, prompt, image_data_url=None, cancel_event=None):
        calls.append(prompt)
        assert waiting.wait(timeout=5)
        yield "text", json.dumps(PLAN, ensure_ascii=False)

    def observe(env):
        if env["type"] == "status" and env["data"]["stage"] == "waiting":
            waiting.set()

    monkeypatch.setattr(harness_engine, "stream_events_with_llm", concurrent_stream)

    def run_on(eng):
        with Session(eng) as db:
            cfg = get_effective_llm_config(db, uid)
            out, _ = harness_runtime.execute_harness_turn(
                db, session_id=sid, user_id=uid, province_code="GD", cfg=cfg, initial_run=True,
                bus=TurnStreamBus(sink=observe),
            )
            return out

    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            f1 = pool.submit(run_on, e1)
            f2 = pool.submit(run_on, e2)
            r1 = f1.result(timeout=10)
            r2 = f2.result(timeout=10)

        assert r1 == r2
        assert len(r1["turns"]) == 2
        assert r1["turns"][1]["mode"] == "live_llm"
        assert r1["turns"][1]["content_md"] == PLAN["lesson_md"]
        assert waiting.is_set() and len(calls) == 1
        assert r1["current_node_id"] == "dir"
        assert [n["id"] for n in r1["plan"]["nodes"]] == ["dir", "sum"]
        assert datetime.fromisoformat(r1["updated_at"]).replace(tzinfo=timezone.utc) == frozen_ts + timedelta(microseconds=1)
    finally:
        e1.dispose()
        e2.dispose()


@pytest.mark.parametrize("scenario", ["success", "cancel", "publish_failure"])
def test_real_multiprocess_concurrent_retries_commit_uniquely(tmp_path, scenario):
    """Two separate OS Python processes racing to retry the same failed opening commit exactly once."""
    db_file = tmp_path / "real_mp.db"
    db_url = f"sqlite:///{db_file.as_posix()}"
    eng = _build_engine(db_url)
    create_db_and_tables(eng)

    uid = "mp_proc_" + uuid4().hex
    waiting = threading.Event()
    req_counter = {"count": 0}
    counter_lock = threading.Lock()

    class MockOpenAIHandler(BaseHTTPRequestHandler):
        def log_message(self, format, *args):
            return

        def do_GET(self):
            assert self.path == "/waiting"
            waiting.set()
            self.send_response(204)
            self.end_headers()

        def do_POST(self):
            length = int(self.headers.get("Content-Length") or 0)
            _ = self.rfile.read(length)
            with counter_lock:
                req_counter["count"] += 1
                idx = req_counter["count"]
            # Hold the model until the other process observes the live lease.
            # Sequential calls cannot give a false pass.
            if not waiting.wait(timeout=10):
                self.send_error(500)
                return
            payload = {**PLAN, "lesson_md": f"独立进程#{idx}生成的首步讲解"}
            chunk = {
                "id": f"chatcmpl-{idx}",
                "object": "chat.completion.chunk",
                "choices": [{"index": 0, "delta": {"content": json.dumps(payload, ensure_ascii=False)}, "finish_reason": "stop"}],
            }
            body = f"data: {json.dumps(chunk, ensure_ascii=False)}\n\ndata: [DONE]\n\n".encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    server = ThreadingHTTPServer(("127.0.0.1", 0), MockOpenAIHandler)
    port = server.server_address[1]
    srv_thread = threading.Thread(target=server.serve_forever, daemon=True)
    srv_thread.start()

    try:
        with Session(eng) as db:
            db.add(ProvinceProfile(code="GD", name="广东", exam_mode="3+1+2", textbook_version="人教版"))
            db.flush()
            db.add(User(id=uid, username=uid, display_name="多进程学员", role="student", province_code="GD"))
            db.flush()
            db.add(UserLLMConfig(
                user_id=uid, provider="openai", model_name="synthetic-mp",
                api_key="synthetic-key", base_url=f"http://127.0.0.1:{port}/v1",
            ))
            ls = LearningSession(user_id=uid, title=TOPIC[:180], subject="math", mode="practice", phase="teaching")
            db.add(ls)
            db.commit()
            db.refresh(ls)
            db.add(LearningTurn(
                session_id=ls.id, role="user", phase="teaching", content_md=TOPIC,
                widget_json=json.dumps({"kind": "user_image", "image_data_url": IMAGE}), mode="user",
            ))
            db.add(LearningTurn(
                session_id=ls.id, role="assistant", phase="teaching",
                content_md="### 学习路线生成失败", widget_json="", mode="llm_error",
            ))
            db.commit()
            sid = ls.id

        worker_code = (
            "import json, sys, threading, urllib.request\n"
            "from app.services.learning_evidence import TurnStreamBus\n"
            "from sqlmodel import Session\n"
            "from app.database import engine\n"
            "from app.llm.providers import get_effective_llm_config\n"
            "from app.services import harness_runtime\n"
            "sid, uid = int(sys.argv[1]), sys.argv[2]\n"
            "stop = threading.Event()\n"
            "def observe(env):\n"
            "    if env['type'] == 'status' and env['data']['stage'] == 'waiting':\n"
            "        urllib.request.urlopen(sys.argv[3], timeout=5).close()\n"
            "    if env['type'] == 'delta' and '#1' in env['data']['delta']:\n"
            "        if sys.argv[4] == 'cancel': stop.set()\n"
            "        if sys.argv[4] == 'publish_failure': harness_runtime.persist_citations = fail_publish\n"
            "def fail_publish(*args):\n"
            "    raise RuntimeError('simulated publish failure')\n"
            "try:\n"
            "    with Session(engine) as db:\n"
            "        cfg = get_effective_llm_config(db, uid)\n"
            "        out, _ = harness_runtime.execute_harness_turn(db, session_id=sid, user_id=uid, province_code='GD', cfg=cfg, "
            "initial_run=True, cancel_event=stop, bus=TurnStreamBus(sink=observe))\n"
            "except RuntimeError as exc:\n"
            "    if str(exc) != 'simulated publish failure': raise\n"
            "    out = {'failure': str(exc)}\n"
            "print(json.dumps(out, ensure_ascii=False))\n"
        )
        backend_dir = str(Path(__file__).resolve().parents[1])
        # A parent launched with -X utf8 does not pass that flag to children on Windows.
        env = {**os.environ, "PYTHONPATH": backend_dir, "DATABASE_URL": db_url, "LLM_API_KEY": "",
               "PYTHONIOENCODING": "utf-8", "NO_PROXY": "127.0.0.1,localhost"}
        args = [sys.executable, "-c", worker_code, str(sid), uid, f"http://127.0.0.1:{port}/waiting", scenario]
        p1 = subprocess.Popen(
            args,
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, encoding="utf-8", env=env,
        )
        p2 = subprocess.Popen(
            args,
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, encoding="utf-8", env=env,
        )
        out1, err1 = p1.communicate(timeout=20)
        out2, err2 = p2.communicate(timeout=20)
        assert p1.returncode == 0, err1
        assert p2.returncode == 0, err2

        r1 = json.loads(out1)
        r2 = json.loads(out2)
        assert waiting.is_set()
        assert req_counter["count"] == (1 if scenario == "success" else 2)
        if scenario != "success":
            if not r1.get("current_node_id"):
                r1, r2 = r2, r1
            if scenario == "cancel":
                failed(r2, "llm_error")
            else:
                assert r2 == {"failure": "simulated publish failure"}
            assert "#2" in r1["turns"][1]["content_md"]
        else:
            assert r1 == r2
        assert len(r1["turns"]) == 2
        assert r1["turns"][0]["role"] == "user" and r1["turns"][0]["content_md"] == TOPIC
        assert r1["turns"][1]["role"] == "assistant" and r1["turns"][1]["mode"] == "live_llm"
        assert r1["current_node_id"] == "dir"
        assert [n["id"] for n in r1["plan"]["nodes"]] == ["dir", "sum"]

        with Session(eng) as db:
            db_turns = db.exec(select(LearningTurn).where(LearningTurn.session_id == sid)).all()
            assert len(db_turns) == 2
            assert db.exec(select(LearningSession.id).where(LearningSession.user_id == uid)).all() == [sid]
            assert db.get(OpeningLease, sid) is None
    finally:
        server.shutdown()
        server.server_close()
        eng.dispose()
