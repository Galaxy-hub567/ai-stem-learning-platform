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
