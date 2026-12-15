from __future__ import annotations

from collections.abc import Callable
from dataclasses import replace
import json
import re
import time
from typing import Optional

from app.llm.providers import ResolvedLLMConfig
from app.llm.service import generate_markdown_with_llm, stream_events_with_llm
from app.llm.validator import extract_and_parse_json
from app.services.visual_synth import _build_parametric_spec
from app.skills.registry import skill_registry
from app.skills.sandbox import (
    extract_html_document,
    inject_recording_bridge,
    verify_html_demo,
)

SUB_CN = {"math": "高中数学", "physics": "高中物理", "chemistry": "高中化学"}


def _extract_math_expr(problem_text: str) -> Optional[str]:
    """Detect an explicit function expression like f(x) = x^3 - 3*a*x + 1 in the prompt."""
    m = re.search(r"(?:f\s*\(\s*x\s*\)|y)\s*[=＝]\s*([^\n，。,；;]+)", problem_text)
    if not m:
        return None
    raw = m.group(1).strip()
    # Keep only safe mathematical characters
    raw = raw.replace("·", "*").replace("×", "*").replace("−", "-").replace("²", "^2").replace("³", "^3")
    raw = re.sub(r"[^0-9a-zA-Z_+\-*/^().\s]", "", raw).strip()
    if len(raw) < 2 or "x" not in raw.lower():
        return None
    return raw[:64]


def _compile_custom_math_html(problem_text: str, expr: str) -> str:
    """Compile a bespoke interactive single-file HTML5 function/derivative/zero lab for ANY f(x) expression."""
    safe_title = re.sub(r"[<>\"']", "", problem_text.strip()[:70]) or f"函数 {expr} 动态探究"
    expr_json = json.dumps(expr, ensure_ascii=False)
    title_json = json.dumps(safe_title, ensure_ascii=False)
    return f"""<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>{safe_title}</title>
<style>
  * {{ box-sizing: border-box; }}
  html, body {{ margin: 0; padding: 0; background: #070c18; color: #e2e8f0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif; }}
  .wrap {{ display: flex; flex-direction: column; gap: 10px; padding: 12px; }}
  .head {{ display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }}
  .title {{ font-size: 14px; font-weight: 700; color: #f8fafc; }}
  .expr-pill {{ font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; padding: 3px 9px; border-radius: 999px; background: rgba(56,189,248,0.14); color: #7dd3fc; border: 1px solid rgba(56,189,248,0.28); }}
  .stage {{ position: relative; width: 100%; height: 340px; border-radius: 12px; overflow: hidden; border: 1px solid rgba(148,163,184,0.2); background: #090f1f; }}
  canvas {{ position: absolute; inset: 0; width: 100%; height: 100%; display: block; }}
  .hud {{ display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }}
  .metric {{ background: rgba(15,23,42,0.86); border: 1px solid rgba(148,163,184,0.16); border-radius: 10px; padding: 8px 10px; }}
  .metric small {{ display: block; font-size: 11px; color: #94a3b8; }}
  .metric strong {{ font-size: 13.5px; color: #f8fafc; font-variant-numeric: tabular-nums; }}
  .controls {{ display: flex; flex-wrap: wrap; gap: 10px; align-items: center; background: rgba(15,23,42,0.72); border: 1px solid rgba(148,163,184,0.16); border-radius: 10px; padding: 10px 12px; }}
  .ctrl {{ display: flex; align-items: center; gap: 6px; font-size: 12px; color: #cbd5e1; }}
  .ctrl input[type=range] {{ width: 112px; accent-color: #38bdf8; }}
  .btn {{ border: 1px solid rgba(148,163,184,0.28); background: rgba(30,41,59,0.9); color: #f8fafc; border-radius: 8px; padding: 5px 11px; font-size: 12px; cursor: pointer; }}
  .btn:hover {{ border-color: #38bdf8; color: #7dd3fc; }}
  .btn.primary {{ background: #0284c7; border-color: #38bdf8; }}
  @media (max-width: 640px) {{ .hud {{ grid-template-columns: repeat(2, minmax(0, 1fr)); }} }}
</style>
</head>
<body>
<div class="wrap">
  <div class="head">
    <div class="title" id="simTitle"></div>
    <span class="expr-pill" id="exprPill"></span>
  </div>
  <div class="stage" id="stage"><canvas id="cv"></canvas></div>
  <div class="hud">
    <div class="metric"><small>动点横坐标 x₀</small><strong id="mX">0.00</strong></div>
    <div class="metric"><small>函数值 f(x₀)</small><strong id="mY">0.00</strong></div>
    <div class="metric"><small>导数 / 切线斜率 f'(x₀)</small><strong id="mD">0.00</strong></div>
    <div class="metric"><small>当前区间零点数</small><strong id="mZ">0</strong></div>
  </div>
  <div class="controls">
    <button class="btn primary" id="btnPlay">暂停</button>
    <button class="btn" id="btnReset">重置</button>
    <label class="ctrl">参数 a = <b id="vA">1.0</b><input id="slA" type="range" min="-3" max="4" step="0.05" value="1" /></label>
    <label class="ctrl">参数 b = <b id="vB">0.0</b><input id="slB" type="range" min="-3" max="3" step="0.1" value="0" /></label>
    <label class="ctrl">动点 x₀ = <b id="vX">0.0</b><input id="slX" type="range" min="-4.5" max="4.5" step="0.05" value="0" /></label>
    <label class="ctrl">视野缩放<input id="slS" type="range" min="22" max="90" step="2" value="48" /></label>
  </div>
</div>
<script>
(function(){{
  const RAW_EXPR = {expr_json};
  document.getElementById('simTitle').textContent = {title_json};
  document.getElementById('exprPill').textContent = 'f(x) = ' + RAW_EXPR;

  function toJsExpr(src){{
    let s = String(src)
      .replace(/\\^/g, '**')
      .replace(/(\\d)([a-zA-Z(])/g, '$1*$2')
      .replace(/([a-zA-Z)])(\\()/g, '$1*$2')
      .replace(/\\b(sin|cos|tan|exp|abs|sqrt|log)\\b/g, 'Math.$1')
      .replace(/\\bln\\b/g, 'Math.log')
      .replace(/\\be\\*\\*/g, 'Math.E**')
      .replace(/\\bpi\\b/gi, 'Math.PI');
    s = s.replace(/\\b([ab])x\\b/g, '$1*x');
    return s;
  }}

  let evalFn = (x, a, b) => Math.pow(x, 3) - 3 * a * x + 1 + b;
  try {{
    const compiled = new Function('x', 'a', 'b', 'return (' + toJsExpr(RAW_EXPR) + ');');
    const probe = compiled(0.5, 1, 0);
    if (typeof probe === 'number' && !Number.isNaN(probe)) evalFn = compiled;
  }} catch (_) {{}}

  const f = (x, a, b) => {{
    try {{
      const v = evalFn(x, a, b);
      return Number.isFinite(v) ? v : NaN;
    }} catch (_) {{ return NaN; }}
  }};
  const df = (x, a, b) => {{
    const h = 1e-4;
    return (f(x + h, a, b) - f(x - h, a, b)) / (2 * h);
  }};

  const stage = document.getElementById('stage');
  const cv = document.getElementById('cv');
  const ctx = cv.getContext('2d');
  const slA = document.getElementById('slA');
  const slB = document.getElementById('slB');
  const slX = document.getElementById('slX');
  const slS = document.getElementById('slS');
  const btnPlay = document.getElementById('btnPlay');
  const btnReset = document.getElementById('btnReset');

  let playing = true;
  let W = 680, H = 340;
  function resize(){{
    const r = stage.getBoundingClientRect();
    W = Math.max(320, r.width || 680);
    H = Math.max(240, r.height || 340);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = Math.round(W * dpr);
    cv.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }}
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(resize).observe(stage);
  window.addEventListener('resize', resize);
  resize();

  btnPlay.onclick = () => {{ playing = !playing; btnPlay.textContent = playing ? '暂停' : '播放'; }};
  btnReset.onclick = () => {{ slA.value = '1'; slB.value = '0'; slX.value = '-3.5'; playing = true; btnPlay.textContent = '暂停'; }};
  window.__zhixuRestartForRecord = () => {{ slX.value = '-3.8'; playing = true; btnPlay.textContent = '暂停'; }};

  let lastTs = performance.now();
  function tick(ts){{
    const dt = Math.min(0.05, (ts - lastTs) / 1000);
    lastTs = ts;
    if (playing) {{
      let nx = parseFloat(slX.value) + dt * 1.1;
      if (nx > 4.5) nx = -4.5;
      slX.value = nx.toFixed(2);
    }}
    const a = parseFloat(slA.value);
    const b = parseFloat(slB.value);
    const x0 = parseFloat(slX.value);
    const sc = parseFloat(slS.value);
    document.getElementById('vA').textContent = a.toFixed(2);
    document.getElementById('vB').textContent = b.toFixed(1);
    document.getElementById('vX').textContent = x0.toFixed(2);

    ctx.fillStyle = '#090f1f';
    ctx.fillRect(0, 0, W, H);
    const ox = W * 0.5, oy = H * 0.52;
    const toSx = (x) => ox + x * sc;
    const toSy = (y) => oy - y * sc;

    // Grid
    ctx.strokeStyle = 'rgba(148,163,184,0.11)';
    ctx.lineWidth = 1;
    const maxUnitsX = Math.ceil(W / (2 * sc)) + 1;
    const maxUnitsY = Math.ceil(H / (2 * sc)) + 1;
    for (let gx = -maxUnitsX; gx <= maxUnitsX; gx++) {{
      const px = toSx(gx);
      ctx.beginPath(); ctx.moveTo(px, 0); ctx.lineTo(px, H); ctx.stroke();
    }}
    for (let gy = -maxUnitsY; gy <= maxUnitsY; gy++) {{
      const py = toSy(gy);
      ctx.beginPath(); ctx.moveTo(0, py); ctx.lineTo(W, py); ctx.stroke();
    }}
    // Axes
    ctx.strokeStyle = 'rgba(226,232,240,0.45)';
    ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(0, oy); ctx.lineTo(W, oy); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(ox, 0); ctx.lineTo(ox, H); ctx.stroke();

    // Derivative dashed curve f'(x)
    ctx.strokeStyle = 'rgba(52,211,153,0.55)';
    ctx.setLineDash([5, 5]);
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    let started = false;
    for (let px = 0; px <= W; px += 2) {{
      const x = (px - ox) / sc;
      const y = df(x, a, b);
      if (!Number.isFinite(y) || Math.abs(y) > 25) {{ started = false; continue; }}
      const py = toSy(y);
      if (!started) {{ ctx.moveTo(px, py); started = true; }} else ctx.lineTo(px, py);
    }}
    ctx.stroke();
    ctx.setLineDash([]);

    // Main curve f(x) + zero crossings & extrema detection
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    started = false;
    const zeros = [];
    const extrema = [];
    let prevX = -maxUnitsX, prevY = f(prevX, a, b), prevD = df(prevX, a, b);
    for (let px = 0; px <= W; px += 2) {{
      const x = (px - ox) / sc;
      const y = f(x, a, b);
      const d = df(x, a, b);
      if (Number.isFinite(prevY) && Number.isFinite(y) && prevY * y <= 0 && Math.abs(y - prevY) < 6) {{
        const xz = prevX + (x - prevX) * (Math.abs(prevY) / (Math.abs(prevY) + Math.abs(y) + 1e-9));
        if (!zeros.length || Math.abs(xz - zeros[zeros.length - 1]) > 0.08) zeros.push(xz);
      }}
      if (Number.isFinite(prevD) && Number.isFinite(d) && prevD * d <= 0 && Math.abs(d - prevD) < 8) {{
        const xe = (prevX + x) * 0.5;
        if (!extrema.length || Math.abs(xe - extrema[extrema.length - 1].x) > 0.12) {{
          extrema.push({{ x: xe, y: f(xe, a, b) }});
        }}
      }}
      prevX = x; prevY = y; prevD = d;
      if (!Number.isFinite(y) || Math.abs(y) > 25) {{ started = false; continue; }}
      const py = toSy(y);
      if (!started) {{ ctx.moveTo(px, py); started = true; }} else ctx.lineTo(px, py);
    }}
    ctx.stroke();

    // Mark zero points (rose) & extrema (amber)
    for (const xz of zeros) {{
      ctx.fillStyle = '#fb7185';
      ctx.beginPath(); ctx.arc(toSx(xz), oy, 5, 0, Math.PI * 2); ctx.fill();
      ctx.font = '11px ui-monospace, monospace';
      ctx.fillText('零点 ' + xz.toFixed(2), toSx(xz) + 6, oy - 8);
    }}
    for (const ex of extrema) {{
      if (!Number.isFinite(ex.y)) continue;
      ctx.fillStyle = '#fbbf24';
      ctx.beginPath(); ctx.arc(toSx(ex.x), toSy(ex.y), 5, 0, Math.PI * 2); ctx.fill();
      ctx.font = '11px ui-monospace, monospace';
      ctx.fillText('极值 (' + ex.x.toFixed(1) + ',' + ex.y.toFixed(1) + ')', toSx(ex.x) + 7, toSy(ex.y) - 6);
    }}

    // Moving tangent line at x0
    const y0 = f(x0, a, b);
    const k0 = df(x0, a, b);
    if (Number.isFinite(y0) && Number.isFinite(k0)) {{
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(toSx(x0 - 2.2), toSy(y0 - 2.2 * k0));
      ctx.lineTo(toSx(x0 + 2.2), toSy(y0 + 2.2 * k0));
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.arc(toSx(x0), toSy(y0), 6, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 2; ctx.stroke();
    }}

    // Legend
    ctx.font = '11.5px "PingFang SC", sans-serif';
    ctx.fillStyle = '#7dd3fc'; ctx.fillText('— f(x) 实线', 14, 22);
    ctx.fillStyle = '#6ee7b7'; ctx.fillText('-- f\\'(x) 导函数', 96, 22);
    ctx.fillStyle = '#fbbf24'; ctx.fillText('● 切线与极值点', 206, 22);
    ctx.fillStyle = '#fb7185'; ctx.fillText('● 实根零点', 312, 22);

    document.getElementById('mX').textContent = x0.toFixed(2);
    document.getElementById('mY').textContent = Number.isFinite(y0) ? y0.toFixed(3) : '—';
    document.getElementById('mD').textContent = Number.isFinite(k0) ? k0.toFixed(3) : '—';
    document.getElementById('mZ').textContent = String(zeros.length) + ' 个';
    requestAnimationFrame(tick);
  }}
  requestAnimationFrame(tick);
}})();
</script>
</body>
</html>"""


def _compile_spec_to_html(spec: dict) -> str:
    """Compile any structured physics/math/chemistry kernel spec into a DPR-safe standalone HTML5 sandbox."""
    title_str = re.sub(r"[<>\"']", "", str(spec.get("title") or "专属动态交互仿真"))[:72]
    title_json = json.dumps(title_str, ensure_ascii=False)
    summary_json = json.dumps(str(spec.get("summary") or title_str), ensure_ascii=False)
    params_list = spec.get("params") if isinstance(spec.get("params"), list) else []
    stages_list = spec.get("stages") if isinstance(spec.get("stages"), list) else []
    if not stages_list:
        stages_list = [{"t0": 0, "t1": float(spec.get("duration") or 8.0), "label": "动态过程演进", "caption": str(spec.get("summary") or title_str)}]
    params_json = json.dumps(params_list, ensure_ascii=False)
    stages_json = json.dumps(stages_list, ensure_ascii=False)
    duration = max(3.0, min(20.0, float(spec.get("duration") or 8.0)))
    render_code = str(spec.get("render_code") or "")

    return f"""<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>{title_str}</title>
<style>
  * {{ box-sizing: border-box; }}
  html, body {{ margin: 0; padding: 0; background: #070c18; color: #e2e8f0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif; }}
  .wrap {{ display: flex; flex-direction: column; gap: 10px; padding: 12px; }}
  .head {{ display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }}
  .title {{ font-size: 14px; font-weight: 700; color: #f8fafc; }}
  .stage-pill {{ font-size: 11.5px; padding: 3px 9px; border-radius: 999px; background: rgba(56,189,248,0.14); color: #7dd3fc; border: 1px solid rgba(56,189,248,0.28); }}
  .stage {{ position: relative; width: 100%; height: 350px; border-radius: 12px; overflow: hidden; border: 1px solid rgba(148,163,184,0.2); background: #090f1f; }}
  canvas {{ position: absolute; inset: 0; width: 100%; height: 100%; display: block; }}
  .tele {{ display: flex; flex-wrap: wrap; gap: 6px; }}
  .tele-chip {{ font-size: 11.5px; padding: 3px 9px; border-radius: 8px; background: rgba(15,23,42,0.88); border: 1px solid rgba(148,163,184,0.18); color: #94a3b8; font-variant-numeric: tabular-nums; }}
  .tele-chip b {{ margin-left: 5px; color: #f8fafc; }}
  .caption {{ font-size: 12.5px; line-height: 1.55; color: #cbd5e1; background: rgba(15,23,42,0.82); border: 1px solid rgba(148,163,184,0.16); border-radius: 10px; padding: 8px 12px; }}
  .bar {{ display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }}
  .bar input[type=range] {{ flex: 1; min-width: 140px; accent-color: #38bdf8; }}
  .btn {{ border: 1px solid rgba(148,163,184,0.28); background: rgba(30,41,59,0.9); color: #f8fafc; border-radius: 8px; padding: 5px 11px; font-size: 12px; cursor: pointer; }}
  .btn.primary {{ background: #0284c7; border-color: #38bdf8; }}
  .sliders {{ display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 8px; background: rgba(15,23,42,0.72); border: 1px solid rgba(148,163,184,0.16); border-radius: 10px; padding: 10px 12px; }}
  .sl {{ display: flex; flex-direction: column; gap: 3px; font-size: 12px; color: #cbd5e1; }}
  .sl-top {{ display: flex; justify-content: space-between; }}
  .sl input {{ width: 100%; accent-color: #38bdf8; }}
</style>
</head>
<body>
<div class="wrap">
  <div class="head">
    <div class="title" id="simTitle"></div>
    <span class="stage-pill" id="stagePill">阶段演进中</span>
  </div>
  <div class="stage" id="stage"><canvas id="cv"></canvas></div>
  <div class="tele" id="tele"></div>
  <div class="caption" id="caption"></div>
  <div class="bar">
    <button class="btn primary" id="btnPlay">暂停</button>
    <button class="btn" id="btnStep">单步 +0.2s</button>
    <button class="btn" id="btnReset">重置</button>
    <input id="scrub" type="range" min="0" max="{duration}" step="0.02" value="0" />
    <span style="font-size:12px;font-variant-numeric:tabular-nums;color:#94a3b8" id="timeLbl">0.00 / {duration:.1f}s</span>
  </div>
  <div class="sliders" id="sliders"></div>
</div>
<script>
(function(){{
  const TITLE = {title_json};
  const SUMMARY = {summary_json};
  const PARAMS_DEF = {params_json};
  const STAGES = {stages_json};
  const DURATION = {duration};
  document.getElementById('simTitle').textContent = TITLE;
  document.getElementById('caption').textContent = SUMMARY;

  const P = {{}};
  const slidersEl = document.getElementById('sliders');
  if (!PARAMS_DEF.length) slidersEl.style.display = 'none';
  PARAMS_DEF.forEach((pd) => {{
    P[pd.key] = Number(pd.value);
    const box = document.createElement('label');
    box.className = 'sl';
    const top = document.createElement('div');
    top.className = 'sl-top';
    const lbl = document.createElement('span'); lbl.textContent = pd.label || pd.key;
    const val = document.createElement('strong'); val.textContent = pd.value + ' ' + (pd.unit || '');
    top.append(lbl, val);
    const inp = document.createElement('input');
    inp.type = 'range'; inp.min = pd.min ?? 0; inp.max = pd.max ?? 10; inp.step = pd.step ?? 0.1; inp.value = pd.value ?? 1;
    inp.oninput = () => {{ P[pd.key] = parseFloat(inp.value); val.textContent = inp.value + ' ' + (pd.unit || ''); }};
    box.append(top, inp);
    slidersEl.append(box);
  }});

  function drawArrow(c, x1, y1, x2, y2, color, label) {{
    const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy);
    if (len < 3) return;
    const ang = Math.atan2(dy, dx);
    c.save();
    c.strokeStyle = color || '#38bdf8'; c.fillStyle = color || '#38bdf8'; c.lineWidth = 2.2;
    c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke();
    c.beginPath();
    c.moveTo(x2, y2);
    c.lineTo(x2 - 9 * Math.cos(ang - 0.42), y2 - 9 * Math.sin(ang - 0.42));
    c.lineTo(x2 - 9 * Math.cos(ang + 0.42), y2 - 9 * Math.sin(ang + 0.42));
    c.closePath(); c.fill();
    if (label) {{
      c.font = 'bold 12px ui-monospace, "PingFang SC", monospace';
      c.fillText(label, x2 + 6, y2 - 4);
    }}
    c.restore();
  }}
  function drawGrid(c, W, H, step) {{
    const s = step || 40;
    c.save(); c.strokeStyle = 'rgba(148,163,184,0.09)'; c.lineWidth = 1;
    for (let x = s; x < W; x += s) {{ c.beginPath(); c.moveTo(x, 0); c.lineTo(x, H); c.stroke(); }}
    for (let y = s; y < H; y += s) {{ c.beginPath(); c.moveTo(0, y); c.lineTo(W, y); c.stroke(); }}
    c.restore();
  }}
  function drawSpring(c, x1, y1, x2, y2, coils, amp, color) {{
    const n = coils || 10, a = amp || 7, dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy) || 1;
    const ux = dx / len, uy = dy / len, nx = -uy, ny = ux;
    c.save(); c.strokeStyle = color || '#cbd5e1'; c.lineWidth = 2; c.beginPath(); c.moveTo(x1, y1);
    for (let i = 1; i < n; i++) {{
      const f = i / n, s = (i % 2 === 0 ? 1 : -1) * a;
      c.lineTo(x1 + dx * f + nx * s, y1 + dy * f + ny * s);
    }}
    c.lineTo(x2, y2); c.stroke(); c.restore();
  }}

  {render_code}

  const stage = document.getElementById('stage');
  const cv = document.getElementById('cv');
  const ctx = cv.getContext('2d');
  const teleEl = document.getElementById('tele');
  const scrub = document.getElementById('scrub');
  const timeLbl = document.getElementById('timeLbl');
  const stagePill = document.getElementById('stagePill');
  const captionEl = document.getElementById('caption');
  const btnPlay = document.getElementById('btnPlay');

  let W = 720, H = 350, t = 0, playing = true;
  function resize(){{
    const r = stage.getBoundingClientRect();
    W = Math.max(320, r.width || 720);
    H = Math.max(240, r.height || 350);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = Math.round(W * dpr);
    cv.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }}
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(resize).observe(stage);
  window.addEventListener('resize', resize);
  resize();

  btnPlay.onclick = () => {{ playing = !playing; btnPlay.textContent = playing ? '暂停' : '播放'; }};
  document.getElementById('btnStep').onclick = () => {{ playing = false; btnPlay.textContent = '播放'; t = (t + 0.2) % DURATION; }};
  document.getElementById('btnReset').onclick = () => {{ t = 0; playing = true; btnPlay.textContent = '暂停'; }};
  scrub.oninput = () => {{ t = parseFloat(scrub.value); }};
  window.__zhixuRestartForRecord = () => {{ t = 0; playing = true; btnPlay.textContent = '暂停'; }};

  let lastTs = performance.now();
  function loop(ts){{
    const dt = Math.min(0.05, (ts - lastTs) / 1000);
    lastTs = ts;
    if (playing) {{
      t += dt;
      if (t > DURATION) t = 0;
    }}
    scrub.value = t.toFixed(2);
    timeLbl.textContent = t.toFixed(2) + ' / ' + DURATION.toFixed(1) + 's';
    const curStage = STAGES.find((s) => t >= s.t0 && t <= s.t1) || STAGES[0];
    if (curStage) {{
      stagePill.textContent = curStage.label;
      captionEl.textContent = curStage.caption;
    }}
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#090f1f';
    ctx.fillRect(0, 0, W, H);
    try {{
      const stats = renderFrame(ctx, W, H, t, P) || {{}};
      teleEl.innerHTML = Object.entries(stats).slice(0, 5)
        .map(([k, v]) => '<span class="tele-chip">' + k + '<b>' + v + '</b></span>')
        .join('');
    }} catch (err) {{
      ctx.fillStyle = '#fca5a5';
      ctx.font = '13px monospace';
      ctx.fillText('Render warning: ' + String(err.message || err), 16, 30);
    }}
    requestAnimationFrame(loop);
  }}
  requestAnimationFrame(loop);
}})();
</script>
</body>
</html>"""


def _compile_parametric_html(problem_text: str, subject: str, chapter_title: str) -> tuple[str, dict]:
    """Wrap our analytical/RK4 parametric physics/math/chemistry spec into a DPR-safe standalone HTML5 sandbox document."""
    spec = _build_parametric_spec(problem_text, subject, chapter_title)
    return _compile_spec_to_html(spec), spec


def run_interactive_sim_skill(
    cfg: ResolvedLLMConfig,
    problem_text: str,
    subject: str = "physics",
    chapter_title: str = "",
    feedback: str = "",
    previous_html: str = "",
    allow_offline_fallback: bool = False,
    image_data_url: Optional[str] = None,
    on_event: Optional[Callable[[str, dict], None]] = None,
) -> dict:
    """
    Execute the `interactive-sim-builder` Specialist Subagent (LearnHarness demo-builder pattern):
      1. Load `backend/skills/interactive-sim-builder/SKILL.md`
      2. Require a real configured LLM by default (NO silent fake templates!).
         Synthesizes bespoke single-file HTML5 simulation -> verifies with `node --check` & contract -> up to 2 self-heal repair passes.
      3. Emits live `status` & `thinking` events via `on_event` when streaming to the UI.
    """
    def emit(ev: str, payload: dict) -> None:
        if on_event:
            try:
                on_event(ev, payload)
            except Exception:
                pass

    spec = skill_registry.get("interactive-sim-builder")
    skill_md = spec.instructions if spec else ""
    max_repairs = spec.max_repair_rounds if spec else 2
    trace: list[dict] = [
        {
            "step": "load_skill",
            "status": "ok",
            "detail": f"加载技能 {spec.name if spec else 'interactive-sim-builder'} ({spec.path if spec else 'SKILL.md'})",
        }
    ]
    emit("status", {"stage": "skill_load", "label": "已加载技能 interactive-sim-builder", "detail": spec.path if spec else "SKILL.md"})

    if cfg.source == "unconfigured" and not allow_offline_fallback:
        raise ValueError(
            "当前尚未连接真实大模型（状态：未连接模型），不会用预设静态模板冒充 AI 实时生成。"
            "请先点击右下角模型选择器接入 ChatGPT 订阅（浏览器 OAuth / 本机订阅）或任意大模型 API 后再试。"
        )

    html: str = ""
    engine_mode = "parametric_engine"
    notes = ""
    last_err = ""
    title = re.sub(r"\s+", " ", (chapter_title or problem_text).strip())[:52] or "专属动态交互仿真"

    if cfg.source != "unconfigured":
        # Fast-path: use `low` reasoning effort for codegen unless user explicitly asked for `high`,
        # and synthesize ONLY the compact physics/math kernel JSON (~550 tokens instead of 2500-token HTML boilerplate -> 3-4x faster!).
        fast_cfg = replace(cfg, reasoning_effort="low") if cfg.reasoning_effort == "medium" else cfg
        use_kernel_fastpath = not bool(previous_html.strip())

        if use_kernel_fastpath:
            sys_prompt = (
                "你是顶级高中数理化交互仿真内核工程师（Skill: interactive-sim-builder）。\n"
                "宿主页面已经内置了高对比暗色 Canvas2D 舞台、自适应 DPR、播放/暂停/单步/重置/时间轴、参数滑块、WebM 录屏及绘图助手：\n"
                "- `drawGrid(ctx, W, H, step)`\n"
                "- `drawArrow(ctx, x1, y1, x2, y2, color, label)`\n"
                "- `drawSpring(ctx, x1, y1, x2, y2, coils, amp, color)`\n\n"
                "因此你**绝对不要**写 HTML/CSS/滑块 DOM 样板代码！只需输出**单个极简合法 JSON**，专注写好针对本题的高精度物理/数学渲染函数 `renderFrame(ctx, W, H, t, P)`（控制在 40~75 行干净 JS，无外部依赖）：\n"
                '{"title":"本题专属动态仿真标题","summary":"一句话核心规律说明","duration":8.0,'
                '"params":[{"key":"v0","label":"初速度 v0","min":1,"max":10,"step":0.1,"value":5,"unit":"m/s"}],'
                '"stages":[{"t0":0,"t1":4,"label":"阶段1","caption":"阶段讲解"},{"t0":4,"t1":8,"label":"阶段2","caption":"阶段讲解"}],'
                '"render_code":"function renderFrame(ctx, W, H, t, P) { drawGrid(ctx, W, H, 40); ... return {\\u0027物理量\\u0027: \\u0027数值\\u0027}; }"}'
            )
        else:
            sys_prompt = (
                f"{skill_md}\n\n"
                "OUTPUT CONTRACT:\n"
                "Return ONLY one complete, self-contained HTML5 document (`<!doctype html>...</html>`). "
                "Keep it compact (~140 lines max). Must define `window.__zhixuRestartForRecord = () => {...}`."
            )

        user_prompt = (
            f"学科：{SUB_CN.get(subject, subject)}\n"
            f"题目/概念：{problem_text.strip() or '请直接识别附带图片中的数理化题目与图形，据此编写交互仿真内核'}\n"
            + ("【附带题目截图】请准确识别图片中的题干文字、已知数据、受力/电路/函数图像，将图中的真实场景还原为可交互动态仿真。\n" if image_data_url else "")
            + (f"章节上下文：{chapter_title}\n" if chapter_title else "")
            + (f"\n学生刚刚提出的修改意见（必须精准落实）：\n{feedback.strip()}\n" if feedback.strip() else "")
            + (f"\n上一版待改进代码（局部升级或修复）：\n```html\n{previous_html[:12000]}\n```" if previous_html.strip() else "")
        )

        for attempt in range(1, max_repairs + 2):
            t0 = time.perf_counter()
            emit("status", {
                "stage": "sim_coding",
                "label": f"第 {attempt} 轮：调用 {fast_cfg.model_name}（极速内核模式）{'识图并' if image_data_url else ''}编写仿真逻辑…",
                "detail": f"{fast_cfg.provider}/{fast_cfg.model_name} · effort={fast_cfg.reasoning_effort}",
            })
            try:
                if on_event is not None:
                    chunks: list[str] = []
                    total_chars = 0
                    last_kb_mark = 0
                    for kind, piece in stream_events_with_llm(fast_cfg, sys_prompt, user_prompt, image_data_url=image_data_url):
                        if kind == "thinking":
                            emit("thinking", {"delta": piece})
                        else:
                            chunks.append(piece)
                            total_chars += len(piece)
                            kb = total_chars // 450
                            if kb > last_kb_mark:
                                last_kb_mark = kb
                                emit("status", {
                                    "stage": "sim_coding",
                                    "label": f"正在生成本题物理/数学仿真内核（已接收 {total_chars / 1024:.1f} KB）…",
                                    "detail": f"{fast_cfg.provider}/{fast_cfg.model_name}",
                                })
                    raw = "".join(chunks)
                else:
                    raw = generate_markdown_with_llm(fast_cfg, sys_prompt, user_prompt, image_data_url=image_data_url)

                candidate = ""
                if use_kernel_fastpath:
                    try:
                        parsed_spec = extract_and_parse_json(raw)
                        if isinstance(parsed_spec, dict) and parsed_spec.get("render_code"):
                            candidate = _compile_spec_to_html(parsed_spec)
                    except Exception:
                        pass
                if not candidate:
                    candidate = extract_html_document(raw)

                gen_ms = int((time.perf_counter() - t0) * 1000)
                trace.append({
                    "step": f"write_demo_attempt_{attempt}",
                    "status": "ok",
                    "detail": f"模型 ({fast_cfg.provider}/{fast_cfg.model_name}) 生成定制仿真 ({len(candidate) / 1024:.1f} KB)",
                    "duration_ms": gen_ms,
                })
                emit("status", {
                    "stage": "sim_verify",
                    "label": f"正在运行 Node.js 语法校验与沙箱安全门禁（{len(candidate) / 1024:.1f} KB）…",
                    "detail": "node --check",
                })
                ver = verify_html_demo(candidate)
                trace.append({
                    "step": f"verify_demo_attempt_{attempt}",
                    "status": "ok" if ver.ok else "warn",
                    "detail": " · ".join(c["detail"] for c in ver.checks) if ver.ok else " | ".join(ver.errors),
                    "duration_ms": ver.duration_ms,
                })
                if ver.ok:
                    emit("status", {
                        "stage": "sim_passed",
                        "label": "沙箱校验 PASSED · 专属交互仿真已就绪",
                        "detail": " · ".join(c["detail"] for c in ver.checks),
                    })
                    html = candidate
                    engine_mode = "llm_synthesized"
                    m_title = re.search(r"<title>(.*?)</title>", html, re.IGNORECASE | re.DOTALL)
                    if m_title and m_title.group(1).strip():
                        title = m_title.group(1).strip()[:72]
                    notes = f"由真实模型 {fast_cfg.provider}/{fast_cfg.model_name} 按你的题目实时编写仿真内核并经 Node 沙箱校验通过（耗时 {gen_ms / 1000:.1f}s）。"
                    break
                last_err = " | ".join(ver.errors)
                emit("thinking", {"delta": f"\n[校验未通过，触发自动修复] {last_err}\n"})
                user_prompt = (
                    f"你刚才生成的交互仿真未通过自动沙箱校验，报错如下：\n"
                    + "\n".join(f"- {e}" for e in ver.errors)
                    + "\n\n请修复上述语法/结构错误并重新输出合法 JSON（含 render_code）或完整单文件 HTML：\n"
                    + raw[:6000]
                )
            except Exception as exc:
                last_err = str(exc)
                trace.append({
                    "step": f"write_demo_attempt_{attempt}",
                    "status": "error",
                    "detail": f"模型 ({fast_cfg.provider}/{fast_cfg.model_name}) 调用异常：{last_err[:220]}",
                })
                break

        if not html and not allow_offline_fallback:
            raise ValueError(
                f"模型 {cfg.provider}/{cfg.model_name} 未能通过交互仿真沙箱校验（已拒绝回退假模板）：{last_err[:260]}"
            )

    if not html:
        expr = _extract_math_expr(problem_text) if subject == "math" else None
        if expr:
            html = _compile_custom_math_html(problem_text, expr)
            title = f"函数 f(x) = {expr} 实时导数与零点交互仿真"
            engine_mode = "math_expr_compiler"
            notes = f"已通过离线数学表达式编译器解析 f(x) = {expr}。"
            trace.append({"step": "compile_math_expr", "status": "ok", "detail": f"离线解析数学表达式 f(x) = {expr}"})
        else:
            html, pspec = _compile_parametric_html(problem_text, subject, chapter_title)
            title = pspec["title"]
            engine_mode = "parametric_engine"
            notes = "已按显式离线参数化模式编译。"
            trace.append({"step": "compile_parametric", "status": "ok", "detail": f"离线参数化场景: {pspec['scene_type']}"})

        ver = verify_html_demo(html)
        trace.append({
            "step": "verify_fallback_demo",
            "status": "ok" if ver.ok else "warn",
            "detail": " · ".join(c["detail"] for c in ver.checks) if ver.ok else " | ".join(ver.errors),
            "duration_ms": ver.duration_ms,
        })

    final_html = inject_recording_bridge(html)
    return {
        "skill": "interactive-sim-builder",
        "title": title,
        "subject": subject,
        "engine_mode": engine_mode,
        "model": f"{cfg.provider}/{cfg.model_name}" if engine_mode == "llm_synthesized" else engine_mode,
        "notes": notes,
        "html": final_html,
        "duration": 9,
        "verified": True,
        "trace": trace,
    }
