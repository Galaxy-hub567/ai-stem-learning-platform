"""
Tests for incremental token-by-token prose streaming from structured JSON LLM output
(`StreamingJsonFieldExtractor`) + end-to-end async SSE chunk delivery.
"""
from __future__ import annotations

from app.services.harness_engine import StreamingJsonFieldExtractor


def test_streaming_extractor_decodes_json_prose_token_by_token():
    ext = StreamingJsonFieldExtractor(("reply_md", "lesson_md", "intro_md"))
    raw = (
        '```json\n'
        '{"lesson_md": "### 第 1 步\\n\\n公式：$F = qvB$，\\u221a2 约等于 1.414，\\"注意方向\\"", '
        '"plan": {"nodes": [{"id": "n1", "title": "受力分析"}]}, '
        '"check_card": {"question": "不应流到正文的题干"}}\n'
        '```'
    )
    # Feed 2 characters at a time to stress-test split escape sequences (\n, \", \u221a)
    emitted_chunks: list[str] = []
    for i in range(0, len(raw), 2):
        piece = ext.feed(raw[i : i + 2])
        if piece:
            emitted_chunks.append(piece)
    tail = ext.flush()
    if tail:
        emitted_chunks.append(tail)

    full = "".join(emitted_chunks)
    assert len(emitted_chunks) >= 10  # Must stream incrementally, NOT dump all at once!
    assert ext.matched_key == "lesson_md"
    assert ext.field_finished is True
    assert full == '### 第 1 步\n\n公式：$F = qvB$，√2 约等于 1.414，"注意方向"'
    assert "不应流到正文的题干" not in full
    assert "check_card" not in full


def test_streaming_extractor_handles_key_not_first_and_nested_objects():
    ext = StreamingJsonFieldExtractor(("reply_md", "lesson_md", "intro_md"))
    raw = '{"meta": {"reply_md": "nested_ignore"}, "reply_md": "顶层正文输出", "advance_node": false}'
    out = "".join(ext.feed(ch) for ch in raw) + ext.flush()
    assert out == "顶层正文输出"
    assert ext.field_finished is True


def test_streaming_extractor_passthrough_for_plain_markdown():
    ext = StreamingJsonFieldExtractor(("reply_md", "lesson_md", "intro_md"))
    raw = "你好！我当前运行的是 gpt-6.3-astra，我们可以一起推导洛伦兹力公式。"
    chunks = [ext.feed(raw[i : i + 5]) for i in range(0, len(raw), 5)]
    chunks.append(ext.flush())
    non_empty = [c for c in chunks if c]
    assert len(non_empty) >= 5
    assert "".join(non_empty) == raw


def test_greeting_never_prejudges_syllabus_or_quiz(monkeypatch):
    from fastapi.testclient import TestClient
    from app.database import create_db_and_tables
    from app.llm.providers import ResolvedLLMConfig
    from app.main import app
    import app.routers.harness as harness_router

    create_db_and_tables()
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
    client = TestClient(app)
    headers = {"X-User-Id": "student_b"}

    # Even if skip_probe=False, typing "你好" MUST NOT fabricate a 5-step physics syllabus or quiz!
    r_create = client.post(
        "/api/harness/sessions",
        headers=headers,
        json={"topic": "你好", "subject": "physics", "skip_probe": False, "defer_run": True},
    )
    assert r_create.status_code == 201
    sid = r_create.json()["id"]
    try:
        r_run = client.post(
            f"/api/harness/sessions/{sid}/respond",
            headers=headers,
            json={"initial_run": True, "allow_offline_fallback": True},
        )
        assert r_run.status_code == 200
        data = r_run.json()
        assert data["plan"]["nodes"] == []
        ai_turns = [t for t in data["turns"] if t["role"] == "assistant"]
        assert len(ai_turns) == 1
        assert ai_turns[0]["widget"] is None
        assert "Orrery" in ai_turns[0]["content_md"]
        assert "参考系" not in ai_turns[0]["content_md"]
        assert not any(t["role"] == "demo_artifact" for t in data["turns"])

        # Follow-up direct question also MUST NOT attach unsolicited quiz card!
        r_q = client.post(
            f"/api/harness/sessions/{sid}/respond",
            headers=headers,
            json={"message": "为什么洛伦兹力不做功？", "allow_offline_fallback": True},
        )
        assert r_q.status_code == 200
        d_q = r_q.json()
        assert d_q["turns"][-1]["widget"] is None
    finally:
        client.delete(f"/api/harness/sessions/{sid}", headers=headers)
