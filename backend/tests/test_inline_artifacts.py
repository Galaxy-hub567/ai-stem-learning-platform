"""
Tests for Universal Model-Agnostic Inline Artifacts Engine:
  1. `StreamingArtifactSplitFilter` streams Markdown prose cleanly while intercepting
     ```html / ```svg blocks with live progress status updates.
  2. `extract_inline_artifact` extracts full HTML5 or standalone SVG (wrapping SVG in a
     zoomable/pannable interactive stage) and strips external CDN scripts safely.
  3. End-to-end `/api/harness/sessions/{id}/stream` with ANY mocked LLM emitting a
     Warring States historical map (战国七雄形势图) persists a clean chat reply +
     auto-openable `demo_artifact` (`sandbox_demo`, `inline_artifact`).
"""
from __future__ import annotations

from fastapi.testclient import TestClient

from app.database import create_db_and_tables
from app.llm.providers import ResolvedLLMConfig
from app.main import app
from app.services.artifact_extractor import StreamingArtifactSplitFilter, extract_inline_artifact


SAMPLE_WARRING_STATES_REPLY = """已为你绘制可交互的 **战国七雄形势图**，点击右侧地图上任意诸侯国可查看都城与历史特征。

```html
<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>战国七雄形势图（互动版）</title>
<style>body{margin:0;background:#FAF9F5;font-family:sans-serif;}</style>
</head>
<body>
<svg viewBox="0 0 800 520" width="100%" height="460">
  <rect width="800" height="520" fill="#FAF9F5" />
  <circle cx="240" cy="280" r="46" fill="#C96A42" data-state="秦" />
  <text x="240" y="285" text-anchor="middle" fill="#fff">秦 · 咸阳</text>
  <circle cx="540" cy="240" r="42" fill="#2D6A5B" data-state="齐" />
  <text x="540" y="245" text-anchor="middle" fill="#fff">齐 · 临淄</text>
  <circle cx="420" cy="390" r="50" fill="#D49A3A" data-state="楚" />
  <text x="420" y="395" text-anchor="middle" fill="#fff">楚 · 郢</text>
</svg>
<script>
document.querySelectorAll('[data-state]').forEach((el) => {
  el.style.cursor = 'pointer';
  el.addEventListener('click', () => el.setAttribute('opacity', '0.82'));
});
</script>
</body>
</html>
```

如需补充长平之战或秦灭六国路线，直接告诉我即可。
"""


def test_streaming_artifact_splitter_keeps_html_out_of_chat_prose():
    flt = StreamingArtifactSplitFilter()
    prose_chunks: list[str] = []
    statuses: list[str] = []
    for i in range(0, len(SAMPLE_WARRING_STATES_REPLY), 7):
        p, st = flt.feed(SAMPLE_WARRING_STATES_REPLY[i : i + 7])
        if p:
            prose_chunks.append(p)
        if st:
            statuses.append(st)
    tail = flt.flush()
    if tail:
        prose_chunks.append(tail)

    joined_prose = "".join(prose_chunks)
    assert flt.saw_artifact is True
    assert "战国七雄形势图" in joined_prose
    assert "长平之战" in joined_prose
    assert "<!doctype html>" not in joined_prose
    assert "<svg" not in joined_prose
    assert any("绘制交互可视化作品" in s for s in statuses)


def test_extract_inline_svg_wraps_into_zoomable_interactive_stage_and_strips_cdn():
    svg_reply = (
        "这是电场线示意图：\n\n"
        "```svg\n"
        '<svg viewBox="0 0 400 240" xmlns="http://www.w3.org/2000/svg">'
        '<circle cx="120" cy="120" r="24" fill="#C96A42"/><text x="120" y="125">+q</text>'
        '<circle cx="280" cy="120" r="24" fill="#2D6A5B"/><text x="280" y="125">-q</text>'
        '<line x1="145" y1="120" x2="255" y2="120" stroke="#232321" stroke-width="2"/>'
        "</svg>\n"
        "```\n"
    )
    prose, widget = extract_inline_artifact(
        svg_reply,
        subject="physics",
        fallback_title="等量异种电荷电场线",
        model_name="deepseek-chat",
    )
    assert "<svg" not in prose
    assert widget is not None
    assert widget["kind"] == "sandbox_demo"
    assert widget["artifact"]["engine_mode"] == "inline_artifact"
    assert widget["artifact"]["model"] == "deepseek-chat"
    assert "滚轮缩放 · 拖拽平移" in widget["artifact"]["html"]
    assert "zhixu:record_video" in widget["artifact"]["html"]

    # CDN script tags must be stripped cleanly
    cdn_reply = (
        "```html\n"
        '<!doctype html><html><head><title>测试图</title>'
        '<script src="https://evil.cdn.example/lib.js"></script></head>'
        '<body><svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="30"/></svg>'
        "<script>console.log(1);</script></body></html>\n"
        "```"
    )
    _, w2 = extract_inline_artifact(cdn_reply, model_name="qwen-max")
    assert w2 is not None
    assert "evil.cdn.example" not in w2["artifact"]["html"]


def test_any_llm_inline_map_artifact_persists_as_auto_open_demo_turn(monkeypatch):
    import app.routers.harness as harness_router
    import app.services.harness_engine as harness_engine

    create_db_and_tables()
    monkeypatch.setattr(
        harness_router,
        "get_effective_llm_config",
        lambda _db, _uid: ResolvedLLMConfig(
            provider="deepseek",
            model_name="deepseek-chat",
            base_url="https://api.deepseek.com/v1",
            api_key="sk-test-mock",
            temperature=0.3,
            source="user_byok",
        ),
    )

    def fake_stream(_cfg, _sys, _usr, image_data_url=None, cancel_event=None):
        yield ("thinking", "用户需要战国七雄形势图，我将绘制带交互点击的 SVG 地图。")
        for i in range(0, len(SAMPLE_WARRING_STATES_REPLY), 18):
            yield ("text", SAMPLE_WARRING_STATES_REPLY[i : i + 18])

    monkeypatch.setattr(harness_engine, "stream_events_with_llm", fake_stream)

    client = TestClient(app)
    headers = {"X-User-Id": "student_b"}
    r_create = client.post(
        "/api/harness/sessions",
        headers=headers,
        json={"topic": "给我画一张战国七雄形势图", "subject": "physics", "skip_probe": True, "defer_run": True},
    )
    assert r_create.status_code == 201
    sid = r_create.json()["id"]

    try:
        with client.stream(
            "POST",
            f"/api/harness/sessions/{sid}/stream",
            headers=headers,
            json={"initial_run": True},
        ) as resp:
            assert resp.status_code == 200
            raw_sse = "".join(resp.iter_text())

        assert "event: thinking" in raw_sse
        assert "event: delta" in raw_sse
        assert '"stage": "artifact"' in raw_sse

        detail = client.get(f"/api/harness/sessions/{sid}", headers=headers).json()
        turns = detail["turns"]
        ai_turns = [t for t in turns if t["role"] == "assistant"]
        art_turns = [t for t in turns if t["role"] == "demo_artifact"]
        assert len(ai_turns) == 1
        assert "<!doctype html>" not in ai_turns[0]["content_md"]
        assert "战国七雄形势图" in ai_turns[0]["content_md"]
        assert len(art_turns) == 1
        w = art_turns[0]["widget"]
        assert w["kind"] == "sandbox_demo"
        assert w["title"] == "战国七雄形势图（互动版）"
        assert w["artifact"]["engine_mode"] == "inline_artifact"
        assert "秦 · 咸阳" in w["artifact"]["html"]
    finally:
        client.delete(f"/api/harness/sessions/{sid}", headers=headers)
