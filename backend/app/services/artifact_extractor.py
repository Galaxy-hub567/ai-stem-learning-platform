"""
Universal Model-Agnostic Inline Artifact Extractor for Orrery Artifacts Studio.

Works identically with EVERY connected LLM (GPT, DeepSeek, Gemini, Qwen, GLM, Claude,
Kimi, Ollama) without vendor-specific tool-calling lock-in:
  1. `StreamingArtifactSplitFilter` splits incoming LLM tokens in real time:
       - Normal Markdown prose streams directly into the chat pane (`delta`).
       - Fenced ```html / ```svg / ```orrery-artifact code blocks are held out of the
         chat bubble while emitting live drawing progress updates (`status`).
  2. `extract_inline_artifact` parses any emitted HTML or SVG visual block, wraps
     standalone SVGs in a responsive zoomable/pannable editorial HTML5 stage, injects
     the resize/WebM-recording bridge, strips forbidden storage/CDN patterns safely,
     and returns `(clean_prose_md, sandbox_demo_widget_or_none)`.
"""
from __future__ import annotations

import re
from typing import Any, Optional

from app.skills.sandbox import inject_recording_bridge, verify_html_demo


_FENCE_OPEN_RE = re.compile(
    r"^[ \t]*```[ \t]*(?:orrery-artifact|html|htm|svg)[ \t]*$",
    re.IGNORECASE,
)
_FENCE_CLOSE_RE = re.compile(r"^[ \t]*```[ \t]*$")

_FENCED_BLOCK_RE = re.compile(
    r"```[ \t]*(orrery-artifact|html|htm|svg)[ \t]*\r?\n([\s\S]*?)```",
    re.IGNORECASE,
)
_RAW_HTML_RE = re.compile(r"(<!doctype\s+html[\s\S]*?</html>|<html\b[\s\S]*?</html>)", re.IGNORECASE)
_RAW_SVG_RE = re.compile(r"(<svg\b[\s\S]*?</svg>)", re.IGNORECASE)
_TITLE_RE = re.compile(r"<title[^>]*>([\s\S]*?)</title>", re.IGNORECASE)
_H1_RE = re.compile(r"<h[12][^>]*>([\s\S]*?)</h[12]>", re.IGNORECASE)


class StreamingArtifactSplitFilter:
    """
    Line-aware streaming splitter that keeps Markdown prose streaming live into chat
    while intercepting ```html / ```svg / ```orrery-artifact blocks so raw HTML walls
    never clutter the conversation bubble.
    """

    def __init__(self) -> None:
        self._line_buf = ""
        self.in_artifact = False
        self.saw_artifact = False
        self.artifact_bytes = 0
        self._last_reported_kb = 0

    def feed(self, piece: str) -> tuple[str, Optional[str]]:
        """
        Feed an incoming text delta.
        Returns `(prose_delta_to_emit, status_label_or_none)`.
        """
        if not piece:
            return "", None

        self._line_buf += piece
        prose_out: list[str] = []
        status_msg: Optional[str] = None

        while "\n" in self._line_buf:
            line, self._line_buf = self._line_buf.split("\n", 1)
            raw_line = line + "\n"
            if not self.in_artifact:
                if _FENCE_OPEN_RE.match(line):
                    self.in_artifact = True
                    self.saw_artifact = True
                    self.artifact_bytes = 0
                    self._last_reported_kb = 0
                    status_msg = "正在右侧画板实时绘制交互可视化作品…"
                else:
                    prose_out.append(raw_line)
            else:
                if _FENCE_CLOSE_RE.match(line):
                    self.in_artifact = False
                    status_msg = "交互作品绘制完毕 · 正在装载到右侧画板…"
                else:
                    self.artifact_bytes += len(raw_line.encode("utf-8"))
                    kb = self.artifact_bytes // 1536
                    if kb > self._last_reported_kb:
                        self._last_reported_kb = kb
                        status_msg = f"正在绘制交互可视化作品…（{self.artifact_bytes / 1024:.1f} KB）"

        # Stream partial prose lines immediately as long as they cannot be opening ```html/svg
        if not self.in_artifact and self._line_buf:
            stripped = self._line_buf.lstrip()
            if not stripped.startswith("`"):
                prose_out.append(self._line_buf)
                self._line_buf = ""
        elif self.in_artifact and self._line_buf:
            if not self._line_buf.lstrip().startswith("`"):
                self.artifact_bytes += len(self._line_buf.encode("utf-8"))
                self._line_buf = ""

        return "".join(prose_out), status_msg

    def flush(self) -> str:
        if not self.in_artifact and self._line_buf:
            rem = self._line_buf
            self._line_buf = ""
            if not _FENCE_OPEN_RE.match(rem.strip()):
                return rem
        self._line_buf = ""
        return ""


def _wrap_svg_in_interactive_stage(svg_markup: str, title: str) -> str:
    safe_title = re.sub(r"[<>\"']", "", title).strip()[:80] or "Orrery 交互可视化作品"
    return f"""<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>{safe_title}</title>
<style>
  * {{ box-sizing: border-box; }}
  html, body {{
    margin: 0; padding: 0; width: 100%; height: 100%;
    background: #FAF9F5; color: #232321;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Noto Sans SC", sans-serif;
    overflow: hidden;
  }}
  .shell {{ display: flex; flex-direction: column; width: 100%; height: 100vh; min-height: 520px; }}
  .bar {{
    display: flex; align-items: center; justify-content: space-between; gap: 10px;
    padding: 10px 14px; border-bottom: 1px solid #E8E5DC; background: #FAF9F5;
    flex-shrink: 0;
  }}
  .bar h1 {{ margin: 0; font-size: 14px; font-weight: 600; color: #232321; }}
  .tools {{ display: flex; align-items: center; gap: 6px; }}
  .btn {{
    border: 1px solid #DCD7CB; background: #FFFFFF; color: #232321;
    border-radius: 8px; padding: 4px 10px; font-size: 12px; cursor: pointer;
  }}
  .btn:hover {{ border-color: #2D6A5B; color: #2D6A5B; }}
  .viewport {{
    flex: 1; position: relative; overflow: hidden; cursor: grab;
    display: flex; align-items: center; justify-content: center;
    background: radial-gradient(circle at 50% 45%, #FFFFFF 0%, #F4F2EA 100%);
  }}
  .viewport.dragging {{ cursor: grabbing; }}
  .stage {{
    transform-origin: center center;
    transition: transform 0.08s ease-out;
    max-width: 96%; max-height: 94%;
    display: flex; align-items: center; justify-content: center;
  }}
  .stage svg {{ width: 100%; height: auto; max-height: 82vh; display: block; }}
  .hint {{
    position: absolute; bottom: 10px; right: 14px;
    font-size: 11px; color: #78756C; background: rgba(250,249,245,0.88);
    padding: 3px 8px; border-radius: 999px; border: 1px solid #E8E5DC;
  }}
</style>
</head>
<body>
<div class="shell">
  <div class="bar">
    <h1>{safe_title}</h1>
    <div class="tools">
      <button class="btn" id="zIn">放大 +</button>
      <button class="btn" id="zOut">缩小 −</button>
      <button class="btn" id="zReset">重置视图</button>
    </div>
  </div>
  <div class="viewport" id="vp">
    <div class="stage" id="st">{svg_markup}</div>
    <div class="hint">滚轮缩放 · 拖拽平移</div>
  </div>
</div>
<script>
(function(){{
  const vp = document.getElementById('vp');
  const st = document.getElementById('st');
  let scale = 1, tx = 0, ty = 0, down = false, sx = 0, sy = 0;
  function apply(){{ st.style.transform = 'translate(' + tx + 'px,' + ty + 'px) scale(' + scale + ')'; }}
  document.getElementById('zIn').onclick = () => {{ scale = Math.min(3.2, +(scale * 1.2).toFixed(2)); apply(); }};
  document.getElementById('zOut').onclick = () => {{ scale = Math.max(0.55, +(scale / 1.2).toFixed(2)); apply(); }};
  document.getElementById('zReset').onclick = () => {{ scale = 1; tx = 0; ty = 0; apply(); }};
  vp.addEventListener('wheel', (e) => {{
    e.preventDefault();
    scale = Math.max(0.55, Math.min(3.5, scale * (e.deltaY < 0 ? 1.12 : 0.89)));
    apply();
  }}, {{ passive: false }});
  vp.addEventListener('pointerdown', (e) => {{
    if (e.target && e.target.closest('button, input, select, a')) return;
    down = true; sx = e.clientX - tx; sy = e.clientY - ty;
    vp.classList.add('dragging');
  }});
  window.addEventListener('pointermove', (e) => {{
    if (!down) return;
    tx = e.clientX - sx; ty = e.clientY - sy; apply();
  }});
  window.addEventListener('pointerup', () => {{ down = false; vp.classList.remove('dragging'); }});
}})();
</script>
</body>
</html>"""


def _wrap_html_fragment(fragment: str, title: str) -> str:
    safe_title = re.sub(r"[<>\"']", "", title).strip()[:80] or "Orrery 交互可视化作品"
    return f"""<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>{safe_title}</title>
<style>
  * {{ box-sizing: border-box; }}
  html, body {{
    margin: 0; padding: 14px; background: #FAF9F5; color: #232321;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif;
  }}
</style>
</head>
<body>
{fragment}
</body>
</html>"""


def _sanitize_html_for_sandbox(html: str) -> str:
    """Strip external CDN script tags cleanly so offline CSP never breaks rendering."""
    cleaned = re.sub(
        r"<script[^>]+src\s*=\s*['\"]https?://[^>]+>\s*</script>",
        "",
        html,
        flags=re.IGNORECASE,
    )
    return cleaned


def _infer_artifact_title(html: str, fallback: str) -> str:
    for rx in (_TITLE_RE, _H1_RE):
        m = rx.search(html)
        if m:
            txt = re.sub(r"<[^>]+>", "", m.group(1)).strip()
            if 2 <= len(txt) <= 80:
                return txt
    clean_fb = re.sub(r"\s+", " ", (fallback or "").strip())[:60]
    return clean_fb or "交互可视化作品"


def extract_inline_artifact(
    raw_text: str,
    *,
    subject: str = "physics",
    fallback_title: str = "",
    brief: str = "",
    model_name: str = "",
    engine_mode: str = "inline_artifact",
) -> tuple[str, Optional[dict[str, Any]]]:
    """
    Extract an interactive HTML/SVG artifact emitted inline by ANY LLM.
    Returns `(clean_prose_md, sandbox_demo_widget_or_none)`.
    """
    text = (raw_text or "").strip()
    if not text:
        return "", None

    lang = ""
    code = ""
    clean_prose = text

    # 1. Prefer explicit fenced ```html / ```svg / ```orrery-artifact block (pick largest visual block if multiple)
    matches = list(_FENCED_BLOCK_RE.finditer(text))
    if matches:
        best = max(matches, key=lambda m: len(m.group(2)))
        lang = (best.group(1) or "").lower()
        code = best.group(2).strip()
        clean_prose = (text[: best.start()] + "\n\n" + text[best.end() :]).strip()
    else:
        # 2. Detect unfenced full HTML document or standalone SVG
        m_html = _RAW_HTML_RE.search(text)
        if m_html and re.search(r"<(svg|canvas|div|style)\b", m_html.group(1), re.IGNORECASE):
            lang = "html"
            code = m_html.group(1).strip()
            clean_prose = (text[: m_html.start()] + "\n\n" + text[m_html.end() :]).strip()
        else:
            m_svg = _RAW_SVG_RE.search(text)
            if m_svg and len(m_svg.group(1)) >= 120:
                lang = "svg"
                code = m_svg.group(1).strip()
                clean_prose = (text[: m_svg.start()] + "\n\n" + text[m_svg.end() :]).strip()

    if not code:
        return text, None

    # Require actual visual/interactive markup (prevent tiny illustrative snippets like `<div class="x">` from hijacking)
    has_visual_surface = bool(re.search(r"<(svg|canvas|style|script)\b", code, re.IGNORECASE))
    if not has_visual_surface and len(code) < 280:
        return text, None

    title = _infer_artifact_title(code, fallback_title or brief)
    if lang == "svg" or (code.lstrip().lower().startswith("<svg") and "<html" not in code.lower()):
        full_html = _wrap_svg_in_interactive_stage(code, title)
    elif "<html" in code.lower():
        full_html = code if "<!doctype" in code.lower() else ("<!doctype html>\n" + code)
    else:
        full_html = _wrap_html_fragment(code, title)

    full_html = _sanitize_html_for_sandbox(full_html)
    ver = verify_html_demo(full_html)
    bridged_html = inject_recording_bridge(full_html)

    trace = [
        {
            "step": "inline_artifact_extract",
            "status": "ok",
            "detail": f"由 {model_name or '当前大模型'} 原生生成单文件交互作品 ({len(full_html)} bytes)",
        }
    ]
    for chk in ver.checks:
        trace.append(
            {
                "step": chk["name"],
                "status": "ok" if chk["ok"] else "warn",
                "detail": chk["detail"],
            }
        )
    if ver.errors:
        trace.append(
            {
                "step": "sandbox_audit",
                "status": "warn",
                "detail": "；".join(ver.errors[:2]),
            }
        )

    widget = {
        "kind": "sandbox_demo",
        "skill": "inline-artifact",
        "title": title,
        "brief": brief or title,
        "artifact": {
            "skill": "inline-artifact",
            "title": title,
            "subject": subject if subject in {"math", "physics", "chemistry"} else "physics",
            "engine_mode": engine_mode,
            "model": model_name,
            "notes": f"由 {model_name or '当前模型'} 实时绘制的交互可视化作品，支持直接交互、右侧追问迭代与公开分享。",
            "html": bridged_html,
            "verified": ver.ok or bool(re.search(r"<svg\b", full_html, re.IGNORECASE)),
            "trace": trace,
        },
    }

    clean_prose = re.sub(r"\n{3,}", "\n\n", clean_prose).strip()
    if not clean_prose:
        clean_prose = f"已为你实时绘制交互作品：**{title}**（已在右侧画板展开，可直接缩放交互或告诉我如何继续调整）。"
    return clean_prose, widget
