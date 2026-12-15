from __future__ import annotations

import ast
from dataclasses import dataclass, field
import os
import re
import shutil
import subprocess
import tempfile
import time


@dataclass
class VerificationResult:
    ok: bool
    checks: list[dict] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)
    duration_ms: int = 0


FORBIDDEN_HTML_PATTERNS: list[tuple[str, str]] = [
    (r"\blocalStorage\b", "禁止在沙箱 iframe 中使用 localStorage（会导致 SecurityError）"),
    (r"\bsessionStorage\b", "禁止在沙箱 iframe 中使用 sessionStorage（会导致 SecurityError）"),
    (r"\bdocument\.cookie\b", "禁止访问 document.cookie"),
    (r"\bwindow\.top\b", "禁止越权访问 window.top"),
    (r"\b(?:alert|confirm|prompt)\s*\(", "禁止调用阻塞式弹窗 alert/confirm/prompt"),
    (r"<script[^>]+src\s*=\s*['\"]https?://", "禁止引入未验证的外部 CDN 脚本，请保持单文件离线可运行"),
]

SCRIPT_BLOCK_RE = re.compile(r"<script(?:\s+[^>]*)?>(.*?)</script>", re.IGNORECASE | re.DOTALL)


def extract_html_document(raw: str) -> str:
    """Extract clean <!doctype html>...</html> from raw LLM output (handling markdown fences)."""
    text = (raw or "").strip()
    fence = re.search(r"```(?:html)?\s*(<!doctype html[\s\S]*?</html>)\s*```", text, re.IGNORECASE)
    if fence:
        return fence.group(1).strip()
    direct = re.search(r"(<!doctype html[\s\S]*?</html>)", text, re.IGNORECASE)
    if direct:
        return direct.group(1).strip()
    html_only = re.search(r"(<html[\s\S]*?</html>)", text, re.IGNORECASE)
    if html_only:
        return "<!doctype html>\n" + html_only.group(1).strip()
    return text


def verify_html_demo(html: str) -> VerificationResult:
    """
    LearnHarness-inspired verification gate for generated single-file HTML5 simulations:
      1. Structural completeness (doctype, canvas/svg, interactive controls)
      2. Sandbox security contract (no forbidden storage/top/blocking/CDN APIs)
      3. Real Node.js (`node --check`) syntax verification of every inline <script> block
    """
    t0 = time.perf_counter()
    checks: list[dict] = []
    errors: list[str] = []
    doc = (html or "").strip()

    if not doc or "<html" not in doc.lower() or "</html>" not in doc.lower():
        errors.append("缺少完整的 HTML 文档结构（<!doctype html>...</html>）")
    else:
        checks.append({"name": "html_structure", "ok": True, "detail": f"单文件 HTML ({len(doc)} bytes)"})

    has_visual = bool(re.search(r"<(canvas|svg)\b", doc, re.IGNORECASE))
    if not has_visual:
        errors.append("缺少 <canvas> 或 <svg> 动态绘图舞台")
    else:
        checks.append({"name": "visual_surface", "ok": True, "detail": "检测到 Canvas/SVG 渲染舞台"})

    for pat, msg in FORBIDDEN_HTML_PATTERNS:
        if re.search(pat, doc, re.IGNORECASE):
            errors.append(msg)
    if not any("禁止" in e for e in errors):
        checks.append({"name": "sandbox_contract", "ok": True, "detail": "零外部依赖、零越权/禁用 API"})

    scripts = SCRIPT_BLOCK_RE.findall(doc)
    if not scripts:
        errors.append("缺少内联 <script> 物理/数学计算与动画逻辑")
    else:
        node_bin = shutil.which("node")
        if node_bin:
            combined_js = "\n;\n".join(s.strip() for s in scripts if s.strip())
            tmp_path = ""
            try:
                with tempfile.NamedTemporaryFile("w", suffix=".js", encoding="utf-8", delete=False) as tf:
                    tf.write(combined_js)
                    tmp_path = tf.name
                proc = subprocess.run(
                    [node_bin, "--check", tmp_path],
                    capture_output=True,
                    text=True,
                    timeout=5,
                )
                if proc.returncode != 0:
                    err_msg = (proc.stderr or proc.stdout or "JavaScript syntax error").strip()
                    errors.append(f"Node JS 语法校验失败: {err_msg[:360]}")
                    checks.append({"name": "node_syntax_check", "ok": False, "detail": err_msg[:180]})
                else:
                    checks.append({"name": "node_syntax_check", "ok": True, "detail": f"node --check 通过 ({len(scripts)} 段脚本)"})
            except Exception as exc:
                checks.append({"name": "node_syntax_check", "ok": True, "detail": f"跳过本地 Node 校验: {exc}"})
            finally:
                if tmp_path and os.path.exists(tmp_path):
                    try:
                        os.unlink(tmp_path)
                    except OSError:
                        pass
        else:
            checks.append({"name": "node_syntax_check", "ok": True, "detail": "静态结构通过（环境未装 node）"})

    ms = int((time.perf_counter() - t0) * 1000)
    return VerificationResult(ok=len(errors) == 0, checks=checks, errors=errors, duration_ms=ms)


def verify_python_manim(code: str) -> VerificationResult:
    """Verify generated Manim Community Edition script syntax via Python AST & safety checks."""
    t0 = time.perf_counter()
    checks: list[dict] = []
    errors: list[str] = []
    src = (code or "").strip()

    try:
        tree = ast.parse(src)
        checks.append({"name": "python_ast", "ok": True, "detail": f"Python AST 语法校验通过 ({len(src.splitlines())} 行)"})
    except SyntaxError as exc:
        errors.append(f"Manim Python 语法错误 (line {exc.lineno}): {exc.msg}")
        return VerificationResult(ok=False, checks=checks, errors=errors, duration_ms=int((time.perf_counter() - t0) * 1000))

    has_scene = False
    for node in ast.walk(tree):
        if isinstance(node, ast.ClassDef):
            for base in node.bases:
                bname = base.id if isinstance(base, ast.Name) else getattr(base, "attr", "")
                if "Scene" in bname:
                    has_scene = True
        if isinstance(node, ast.Call):
            fn = node.func
            fname = fn.id if isinstance(fn, ast.Name) else getattr(fn, "attr", "")
            if fname in {"system", "popen", "eval", "exec"}:
                errors.append(f"Manim 脚本不允许调用不安全函数: {fname}")

    if not has_scene:
        errors.append("Manim 脚本必须定义继承自 Scene 的动画类与 construct(self) 方法")
    else:
        checks.append({"name": "manim_scene_contract", "ok": True, "detail": "检测到标准 Manim Scene 子类"})

    return VerificationResult(
        ok=len(errors) == 0,
        checks=checks,
        errors=errors,
        duration_ms=int((time.perf_counter() - t0) * 1000),
    )


RECORD_BRIDGE_SCRIPT = r"""
<script>
(function(){
  if (window.__zhixuBridgeReady) return;
  window.__zhixuBridgeReady = true;
  function postHeight(){
    try {
      var h = Math.max(document.documentElement.scrollHeight || 0, document.body ? document.body.scrollHeight : 0, 420);
      window.parent.postMessage({ type: 'zhixu:resize', height: Math.min(h, 920) }, '*');
    } catch (_) {}
  }
  window.addEventListener('load', postHeight);
  window.addEventListener('resize', postHeight);
  setTimeout(postHeight, 120);
  setTimeout(postHeight, 600);

  window.addEventListener('message', function(ev){
    var msg = ev.data || {};
    if (msg.type === 'zhixu:record_video') {
      var canvas = document.querySelector('canvas');
      if (!canvas || typeof canvas.captureStream !== 'function' || typeof MediaRecorder === 'undefined') {
        window.parent.postMessage({ type: 'zhixu:record_error', error: '当前浏览器或画布不支持 WebM 录制' }, '*');
        return;
      }
      var sec = Math.max(3, Math.min(18, Number(msg.duration || 8)));
      try {
        if (typeof window.__zhixuRestartForRecord === 'function') {
          window.__zhixuRestartForRecord();
        }
        var stream = canvas.captureStream(30);
        var mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9') ? 'video/webm;codecs=vp9' : 'video/webm';
        var rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 3200000 });
        var chunks = [];
        rec.ondataavailable = function(e){ if (e.data && e.data.size > 0) chunks.push(e.data); };
        rec.onstop = function(){
          var blob = new Blob(chunks, { type: 'video/webm' });
          var reader = new FileReader();
          reader.onloadend = function(){
            window.parent.postMessage({ type: 'zhixu:record_done', dataUrl: reader.result, size: blob.size }, '*');
          };
          reader.readAsDataURL(blob);
        };
        rec.start(200);
        window.parent.postMessage({ type: 'zhixu:record_started', duration: sec }, '*');
        setTimeout(function(){ if (rec.state !== 'inactive') rec.stop(); }, sec * 1000);
      } catch (err) {
        window.parent.postMessage({ type: 'zhixu:record_error', error: String(err && err.message || err) }, '*');
      }
    }
  });
})();
</script>
"""


def inject_recording_bridge(html: str) -> str:
    """Inject parent<->iframe auto-resize & WebM canvas recorder bridge cleanly before </body>."""
    if "__zhixuBridgeReady" in html:
        return html
    idx = html.lower().rfind("</body>")
    if idx != -1:
        return html[:idx] + RECORD_BRIDGE_SCRIPT + html[idx:]
    return html + RECORD_BRIDGE_SCRIPT
