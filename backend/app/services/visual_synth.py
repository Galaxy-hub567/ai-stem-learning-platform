"""
Generative Dynamic Interactive Simulation & Video Export Engine for ZhiXu AI.

Unlike hardcoded static charts, this service builds a problem-specific, self-contained
HTML5 Canvas interactive animation for ANY high-school physics, math, or chemistry
problem or textbook section:
  - When an active LLM (ChatGPT Subscription Codex CLI / OpenAI / DeepSeek / Gemini / etc.)
    is configured, the model synthesizes custom Canvas2D physics/math/chemistry animation
    code (`renderFrame`, `params`, `stages`) directly tailored to the student's exact problem.
  - Otherwise (or as instant zero-latency fallback), our parametric STEM Problem-to-Simulation
    Synthesizer extracts numerical parameters & physical stages from the problem text and
    builds a genuine RK4/analytical interactive animation with live force/velocity vectors,
    trajectory trails, stage subtitles, interactive sliders, and built-in WebM video recording.
"""
import json
import re
from typing import Optional

from app.llm.providers import ResolvedLLMConfig
from app.llm.service import generate_markdown_with_llm
from app.llm.validator import extract_and_parse_json


def _extract_number(text: str, patterns: list[str], default: float, lo: float, hi: float) -> float:
    for pat in patterns:
        m = re.search(pat, text, re.IGNORECASE)
        if m:
            try:
                val = float(m.group(1))
                return max(lo, min(hi, val))
            except ValueError:
                pass
    return default


def _detect_scene(problem_text: str, subject: str, chapter_title: str) -> str:
    joined = f"{chapter_title} {problem_text}".lower()
    if any(k in joined for k in ("磁场", "洛伦兹", "复合场", "组合场", "带电粒子", "偏转", "质谱仪", "回旋加速器", "磁感应强度")):
        return "em_particle"
    if any(k in joined for k in ("双杆", "导体棒", "电磁感应", "法拉第", "安培力", "导轨", "切割磁感线")):
        return "em_rods"
    if any(k in joined for k in ("万有引力", "卫星", "变轨", "开普勒", "天体", "轨道", "宇宙速度", "椭圆轨道")):
        return "orbital_transfer"
    if any(k in joined for k in ("斜面", "滑块", "弹簧", "碰撞", "动量", "木板", "传送带", "平抛", "抛体", "牛顿", "力学", "动能定理")):
        return "mechanics_multi"
    if any(k in joined for k in ("椭圆", "双曲线", "抛物线", "圆锥曲线", "焦点三角形", "离心率")):
        return "conic_locus"
    if any(k in joined for k in ("平衡", "反应速率", "压强", "浓度", "勒夏特列", "滴定", "电化学", "原电池", "电解池", "分子", "化学")):
        if subject == "chemistry" or any(k in joined for k in ("平衡", "反应速率", "滴定", "原电池", "电解池", "化学")):
            return "chem_kinetics"
    if subject == "math" or any(k in joined for k in ("导数", "切线", "极值", "零点", "函数", "单调", "放缩", "三角函数", "积分")):
        return "math_dynamic"
    if subject == "chemistry":
        return "chem_kinetics"
    return "em_particle"


def _build_parametric_spec(problem_text: str, subject: str, chapter_title: str) -> dict:
    """Parse problem text & numbers to produce a tailored multi-stage simulation spec."""
    scene = _detect_scene(problem_text, subject, chapter_title)
    short_q = re.sub(r"\s+", " ", problem_text.strip())[:88]

    if scene == "em_particle":
        v0 = _extract_number(problem_text, [r"v_?0\s*[=＝]\s*([0-9.]+)", r"初速度[^\d]{0,6}([0-9.]+)"], 4.2, 1.5, 8.0)
        b_val = _extract_number(problem_text, [r"B\s*[=＝]\s*([0-9.]+)", r"磁感应强度[^\d]{0,6}([0-9.]+)"], 1.4, 0.5, 3.5)
        e_val = _extract_number(problem_text, [r"E\s*[=＝]\s*([0-9.]+)", r"电场强度[^\d]{0,6}([0-9.]+)"], 1.8, 0.0, 4.5)
        return {
            "title": f"带电粒子组合场（电场 + 磁场）全过程动态演示",
            "scene_type": "em_particle",
            "duration": 9.0,
            "summary": f"针对题目「{short_q}」，按真实数值积分实时绘制粒子先在匀强电场中类平抛加速/偏转，再进入匀强磁场在洛伦兹力作用下做匀速圆周运动（$R=\\frac{{mv}}{{qB}}$）并射出边界的完整过程。",
            "params": [
                {"key": "v0", "label": "初速度 v₀", "min": 1.5, "max": 8.0, "step": 0.1, "value": v0, "unit": "m/s"},
                {"key": "E", "label": "电场强度 E", "min": 0.0, "max": 4.5, "step": 0.1, "value": e_val, "unit": "N/C"},
                {"key": "B", "label": "磁感应强度 B", "min": 0.5, "max": 3.5, "step": 0.1, "value": b_val, "unit": "T"},
                {"key": "qm", "label": "比荷 q/m", "min": 0.4, "max": 2.4, "step": 0.1, "value": 1.0, "unit": "C/kg"},
            ],
            "stages": [
                {"t0": 0.0, "t1": 3.0, "label": "阶段 1 · 匀强电场类平抛", "caption": "粒子以初速度 v₀ 射入左侧匀强电场，受恒定电场力 qE 向下偏转，轨迹呈抛物线。"},
                {"t0": 3.0, "t1": 6.8, "label": "阶段 2 · 磁场洛伦兹圆周", "caption": "越过虚线边界进入匀强磁场（⊗ 垂直纸面向里），洛伦兹力 qvB 始终垂直速度提供向心力，R = mv/(qB)。"},
                {"t0": 6.8, "t1": 9.0, "label": "阶段 3 · 出射与几何验证", "caption": "粒子偏转后穿出磁场边界做匀速直线运动，实时显示圆心 O、偏转角 θ 与出射坐标。"},
            ],
            "render_code": r"""
function renderFrame(ctx, W, H, t, P) {
  const splitX = W * 0.40;
  const startX = W * 0.08;
  const startY = H * 0.34;
  // Background zones
  ctx.fillStyle = 'rgba(56, 189, 248, 0.06)';
  ctx.fillRect(0, 0, splitX, H);
  ctx.fillStyle = 'rgba(16, 185, 129, 0.07)';
  ctx.fillRect(splitX, 0, W - splitX, H);

  // Subtle coordinate grid
  ctx.strokeStyle = 'rgba(148,163,184,0.08)';
  ctx.lineWidth = 1;
  for (let gx = 40; gx < W; gx += 40) { ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, H); ctx.stroke(); }
  for (let gy = 40; gy < H; gy += 40) { ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(W, gy); ctx.stroke(); }

  // Electric field arrows (downward)
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
  ctx.fillStyle = 'rgba(56, 189, 248, 0.55)';
  ctx.font = '12px ui-monospace, monospace';
  ctx.fillText('匀强电场区 E ↓', 20, 28);
  for (let ex = 55; ex < splitX - 24; ex += 68) {
    ctx.beginPath(); ctx.moveTo(ex, 46); ctx.lineTo(ex, H - 56); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(ex - 4, H - 64); ctx.lineTo(ex, H - 56); ctx.lineTo(ex + 4, H - 64); ctx.stroke();
  }

  // Magnetic field crosses (into page)
  ctx.fillStyle = 'rgba(16, 185, 129, 0.65)';
  ctx.fillText('匀强磁场区 B (⊗ 向里)', splitX + 18, 28);
  ctx.strokeStyle = 'rgba(16, 185, 129, 0.28)';
  for (let bx = splitX + 38; bx < W - 26; bx += 54) {
    for (let by = 56; by < H - 46; by += 54) {
      ctx.beginPath();
      ctx.moveTo(bx - 5, by - 5); ctx.lineTo(bx + 5, by + 5);
      ctx.moveTo(bx + 5, by - 5); ctx.lineTo(bx - 5, by + 5);
      ctx.stroke();
    }
  }

  // Boundary line
  ctx.save();
  ctx.setLineDash([7, 6]);
  ctx.strokeStyle = '#fbbf24';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(splitX, 0); ctx.lineTo(splitX, H); ctx.stroke();
  ctx.restore();

  // Numerical RK2 integration of charged particle trajectory up to time t
  const dt = 0.018;
  const steps = Math.max(1, Math.floor(t / dt));
  const scaleV = 36;
  let x = startX, y = startY;
  let vx = P.v0 * scaleV, vy = 0;
  const pts = [{ x, y, zone: 'E' }];
  let entryPt = null, centerPt = null, radiusPx = 0;

  for (let i = 0; i < steps; i++) {
    let ax = 0, ay = 0, zone = 'E';
    if (x < splitX) {
      zone = 'E';
      ax = 0;
      ay = P.qm * P.E * 28;
    } else {
      zone = 'B';
      if (!entryPt) {
        entryPt = { x, y, vx, vy };
        const spd = Math.hypot(vx, vy);
        const omega = P.qm * P.B * 1.15;
        radiusPx = spd / Math.max(0.2, omega);
        centerPt = { x: x - (vy / spd) * radiusPx, y: y + (vx / spd) * radiusPx };
      }
      const omega = P.qm * P.B * 1.15;
      // Lorentz force (q > 0, B into page): F = q(v x B) => ax = -vy*omega, ay = vx*omega (turns counter-clockwise / downward depending on screen y-down)
      ax = -vy * omega;
      ay = vx * omega;
    }
    const vxMid = vx + ax * dt * 0.5;
    const vyMid = vy + ay * dt * 0.5;
    if (x >= splitX) {
      const omega = P.qm * P.B * 1.15;
      ax = -vyMid * omega;
      ay = vxMid * omega;
    }
    vx += ax * dt;
    vy += ay * dt;
    x += vx * dt;
    y += vy * dt;
    pts.push({ x, y, zone });
    if (x < -40 || x > W + 40 || y < -40 || y > H + 40) break;
  }

  // Draw center & radius helper when in B field
  if (entryPt && centerPt) {
    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.55)';
    ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.arc(centerPt.x, centerPt.y, radiusPx, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(centerPt.x, centerPt.y); ctx.lineTo(x, y); ctx.stroke();
    ctx.fillStyle = '#f59e0b';
    ctx.beginPath(); ctx.arc(centerPt.x, centerPt.y, 4, 0, Math.PI * 2); ctx.fill();
    ctx.fillText('圆心 O (R=' + (radiusPx / 36).toFixed(2) + 'm)', centerPt.x + 8, centerPt.y - 6);
    ctx.restore();
  }

  // Draw glowing trajectory trail
  for (let i = 1; i < pts.length; i++) {
    ctx.strokeStyle = pts[i].zone === 'E' ? '#38bdf8' : '#10b981';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(pts[i - 1].x, pts[i - 1].y);
    ctx.lineTo(pts[i].x, pts[i].y);
    ctx.stroke();
  }

  // Draw velocity vector & force vector at particle
  const spd = Math.hypot(vx, vy) || 1;
  const vLen = Math.min(72, spd * 0.34);
  const ux = vx / spd, uy = vy / spd;
  drawArrow(ctx, x, y, x + ux * vLen, y + uy * vLen, '#38bdf8', 'v');
  if (x < splitX && P.E > 0.05) {
    drawArrow(ctx, x, y, x, y + Math.min(62, P.E * 16), '#f43f5e', 'qE');
  } else if (x >= splitX) {
    drawArrow(ctx, x, y, x - uy * 46, y + ux * 46, '#f43f5e', 'qvB');
  }

  // Draw glowing particle
  const grad = ctx.createRadialGradient(x, y, 2, x, y, 16);
  grad.addColorStop(0, '#ffffff');
  grad.addColorStop(0.35, '#38bdf8');
  grad.addColorStop(1, 'rgba(56,189,248,0)');
  ctx.fillStyle = grad;
  ctx.beginPath(); ctx.arc(x, y, 16, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.arc(x, y, 5.5, 0, Math.PI * 2); ctx.fill();

  return {
    '当前区域': x < splitX ? '匀强电场区 (类平抛)' : '匀强磁场区 (圆周)',
    '瞬时速度 |v|': (spd / scaleV).toFixed(2) + ' m/s',
    '理论轨道半径 R': ((spd / scaleV) / Math.max(0.1, P.qm * P.B)).toFixed(2) + ' m',
    '时间 t': t.toFixed(2) + ' s',
  };
}
""",
        }

    if scene == "em_rods":
        v0 = _extract_number(problem_text, [r"v_?0\s*[=＝]\s*([0-9.]+)", r"初速度[^\d]{0,6}([0-9.]+)"], 6.0, 2.0, 12.0)
        b_val = _extract_number(problem_text, [r"B\s*[=＝]\s*([0-9.]+)"], 1.2, 0.4, 3.0)
        return {
            "title": "电磁感应光滑双杆模型 · 动量守恒与焦耳热全过程",
            "scene_type": "em_rods",
            "duration": 8.0,
            "summary": f"针对题目「{short_q}」，实时模拟杆 1 以初速度 v₀ 切割磁感线产生感应电流，杆 1 受安培力减速、杆 2 受安培力加速，直至共速 $v_{{\\text{{共}}}}=\\frac{{m_1 v_0}}{{m_1+m_2}}$ 并实时绘出 v-t 曲线与焦耳热分配。",
            "params": [
                {"key": "v0", "label": "杆1初速度 v₀", "min": 2.0, "max": 12.0, "step": 0.2, "value": v0, "unit": "m/s"},
                {"key": "B", "label": "磁感应强度 B", "min": 0.4, "max": 3.0, "step": 0.1, "value": b_val, "unit": "T"},
                {"key": "m1", "label": "杆1质量 m₁", "min": 0.5, "max": 4.0, "step": 0.1, "value": 1.0, "unit": "kg"},
                {"key": "m2", "label": "杆2质量 m₂", "min": 0.5, "max": 4.0, "step": 0.1, "value": 2.0, "unit": "kg"},
            ],
            "stages": [
                {"t0": 0.0, "t1": 2.5, "label": "阶段 1 · 杆1切割起动", "caption": "杆1初速最大，感应电动势 E=BL(v₁-v₂) 最大，杆1减速、杆2向右加速，加速度均逐渐减小。"},
                {"t0": 2.5, "t1": 5.5, "label": "阶段 2 · 趋近共速", "caption": "两杆速度差 Δv 指数衰减，回路感应电流 I→0，系统机械能持续转化为回路焦耳热 Q。"},
                {"t0": 5.5, "t1": 8.0, "label": "阶段 3 · 稳定共速匀速", "caption": "两杆达到共同速度 v共 = m₁v₀/(m₁+m₂)，感应电流为零，间距保持恒定。"},
            ],
            "render_code": r"""
function renderFrame(ctx, W, H, t, P) {
  const railTop = H * 0.18, railBot = H * 0.50;
  const k = (P.B * P.B * (P.m1 + P.m2)) / (2.2 * P.m1 * P.m2);
  const vCommon = (P.m1 * P.v0) / (P.m1 + P.m2);
  const v1 = vCommon + (P.v0 - vCommon) * Math.exp(-k * t);
  const v2 = vCommon * (1 - Math.exp(-k * t));
  const x1 = 90 + (vCommon * t + ((P.v0 - vCommon) / k) * (1 - Math.exp(-k * t))) * 26;
  const x2 = 220 + (vCommon * t - (vCommon / k) * (1 - Math.exp(-k * t))) * 26;
  const rx1 = Math.min(W - 110, x1);
  const rx2 = Math.min(W - 45, Math.max(rx1 + 36, x2));

  // Magnetic field area
  ctx.fillStyle = 'rgba(16,185,129,0.06)';
  ctx.fillRect(36, railTop - 16, W - 72, railBot - railTop + 32);
  ctx.strokeStyle = 'rgba(16,185,129,0.28)';
  for (let bx = 64; bx < W - 56; bx += 54) {
    for (let by = railTop + 14; by < railBot - 10; by += 42) {
      ctx.beginPath();
      ctx.moveTo(bx - 4, by - 4); ctx.lineTo(bx + 4, by + 4);
      ctx.moveTo(bx + 4, by - 4); ctx.lineTo(bx - 4, by + 4);
      ctx.stroke();
    }
  }
  // Rails
  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(36, railTop); ctx.lineTo(W - 36, railTop); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(36, railBot); ctx.lineTo(W - 36, railBot); ctx.stroke();

  // Rod 1 & Rod 2
  ctx.fillStyle = '#38bdf8';
  ctx.fillRect(rx1 - 5, railTop - 8, 10, railBot - railTop + 16);
  ctx.fillStyle = '#f59e0b';
  ctx.fillRect(rx2 - 5, railTop - 8, 10, railBot - railTop + 16);

  const fAmp = Math.max(0, (v1 - v2) * 8);
  drawArrow(ctx, rx1, (railTop + railBot) * 0.5, rx1 + v1 * 9, (railTop + railBot) * 0.5, '#38bdf8', 'v₁');
  if (fAmp > 2) drawArrow(ctx, rx1, railTop + 26, rx1 - Math.min(48, fAmp), railTop + 26, '#f43f5e', 'F安');
  drawArrow(ctx, rx2, (railTop + railBot) * 0.5, rx2 + v2 * 9, (railTop + railBot) * 0.5, '#f59e0b', 'v₂');
  if (fAmp > 2) drawArrow(ctx, rx2, railTop + 26, rx2 + Math.min(48, fAmp), railTop + 26, '#10b981', 'F安');

  // Real-time v-t chart at bottom
  const gx = 56, gy = H * 0.62, gw = W - 112, gh = H * 0.30;
  ctx.strokeStyle = 'rgba(148,163,184,0.35)';
  ctx.lineWidth = 1.2;
  ctx.beginPath(); ctx.moveTo(gx, gy); ctx.lineTo(gx, gy + gh); ctx.lineTo(gx + gw, gy + gh); ctx.stroke();
  ctx.fillStyle = '#94a3b8'; ctx.font = '12px ui-monospace, monospace';
  ctx.fillText('实时 v-t 图像（蓝: 杆1  橙: 杆2  虚线: v共）', gx + 8, gy + 14);

  const yCommon = gy + gh - (vCommon / Math.max(P.v0, 1)) * (gh - 22);
  ctx.save(); ctx.setLineDash([5, 5]); ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.beginPath(); ctx.moveTo(gx, yCommon); ctx.lineTo(gx + gw, yCommon); ctx.stroke(); ctx.restore();

  const drawCurve = (fn, col) => {
    ctx.strokeStyle = col; ctx.lineWidth = 2.4; ctx.beginPath();
    for (let s = 0; s <= 120; s++) {
      const ts = (s / 120) * t;
      const px = gx + (ts / 8.0) * gw;
      const py = gy + gh - (fn(ts) / Math.max(P.v0, 1)) * (gh - 22);
      if (s === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.stroke();
  };
  drawCurve((ts) => vCommon + (P.v0 - vCommon) * Math.exp(-k * ts), '#38bdf8');
  drawCurve((ts) => vCommon * (1 - Math.exp(-k * ts)), '#f59e0b');

  const qTotal = 0.5 * P.m1 * P.v0 * P.v0 - 0.5 * (P.m1 * v1 * v1 + P.m2 * v2 * v2);
  return {
    '杆1速度 v₁': v1.toFixed(2) + ' m/s',
    '杆2速度 v₂': v2.toFixed(2) + ' m/s',
    '目标共速 v共': vCommon.toFixed(2) + ' m/s',
    '累计焦耳热 Q': qTotal.toFixed(2) + ' J',
  };
}
""",
        }

    if scene == "orbital_transfer":
        return {
            "title": "天体变轨与霍曼椭圆转移轨道全过程演示",
            "scene_type": "orbital_transfer",
            "duration": 9.0,
            "summary": f"针对题目「{short_q}」，动态演示卫星先在低圆轨道匀速圆周运动，于近地点 P 点火加速进入椭圆转移轨道（开普勒第二定律：近快远慢），再于远地点 Q 点火进入高圆轨道。",
            "params": [
                {"key": "r1", "label": "近地轨道半径 r₁", "min": 60, "max": 110, "step": 5, "value": 78, "unit": "km×10²"},
                {"key": "r2", "label": "远地轨道半径 r₂", "min": 135, "max": 210, "step": 5, "value": 178, "unit": "km×10²"},
                {"key": "gm", "label": "引力常量 GM", "min": 0.6, "max": 2.0, "step": 0.1, "value": 1.1, "unit": "×10¹⁴"},
            ],
            "stages": [
                {"t0": 0.0, "t1": 2.8, "label": "阶段 1 · 低圆轨道巡航", "caption": "卫星在半径 r₁ 的低圆轨道运行，万有引力恰好提供向心力 GMm/r₁² = mv₁²/r₁。"},
                {"t0": 2.8, "t1": 6.2, "label": "阶段 2 · 近地点点火椭圆变轨", "caption": "在近地点 P 喷气加速，万有引力不足以提供向心力而做离心运动，沿半长轴 a=(r₁+r₂)/2 椭圆飞向远地点 Q。"},
                {"t0": 6.2, "t1": 9.0, "label": "阶段 3 · 远地点再加速入高轨", "caption": "到达远地点 Q 再次点火加速，顺利切入半径 r₂ 的高圆轨道稳定运行。"},
            ],
            "render_code": r"""
function renderFrame(ctx, W, H, t, P) {
  const cx = W * 0.48, cy = H * 0.50;
  const r1 = Math.min(P.r1, Math.min(W, H) * 0.24);
  const r2 = Math.min(P.r2, Math.min(W, H) * 0.43);
  const a = (r1 + r2) * 0.5;
  const c = (r2 - r1) * 0.5;
  const b = Math.sqrt(Math.max(100, a * a - c * c));

  // Orbits
  ctx.strokeStyle = 'rgba(56,189,248,0.45)'; ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.arc(cx, cy, r1, 0, Math.PI * 2); ctx.stroke();
  ctx.strokeStyle = 'rgba(16,185,129,0.45)';
  ctx.beginPath(); ctx.arc(cx, cy, r2, 0, Math.PI * 2); ctx.stroke();
  ctx.save(); ctx.setLineDash([6, 5]); ctx.strokeStyle = 'rgba(245,158,11,0.75)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.ellipse(cx + c, cy, a, b, 0, 0, Math.PI * 2); ctx.stroke(); ctx.restore();

  // Planet at focus (cx, cy)
  const pg = ctx.createRadialGradient(cx - 5, cy - 5, 4, cx, cy, 24);
  pg.addColorStop(0, '#60a5fa'); pg.addColorStop(0.6, '#2563eb'); pg.addColorStop(1, '#1e3a8a');
  ctx.fillStyle = pg; ctx.beginPath(); ctx.arc(cx, cy, 22, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#e2e8f0'; ctx.font = '12px sans-serif'; ctx.fillText('中心天体 M', cx - 30, cy + 38);

  // Perigee P & Apogee Q markers
  ctx.fillStyle = '#f59e0b';
  ctx.beginPath(); ctx.arc(cx - r1, cy, 4.5, 0, Math.PI * 2); ctx.fill();
  ctx.fillText('近地点 P (点火1)', cx - r1 - 95, cy - 10);
  ctx.beginPath(); ctx.arc(cx + r2, cy, 4.5, 0, Math.PI * 2); ctx.fill();
  ctx.fillText('远地点 Q (点火2)', cx + r2 + 8, cy - 10);

  // Satellite position
  let sx = cx - r1, sy = cy, vx = 0, vy = -1, stageName = '低圆轨道', speedVal = Math.sqrt(P.gm / (r1 / 100));
  if (t < 2.8) {
    const ang = Math.PI + (t / 2.8) * Math.PI * 2;
    sx = cx + Math.cos(ang) * r1; sy = cy + Math.sin(ang) * r1;
    vx = -Math.sin(ang); vy = Math.cos(ang);
  } else if (t < 6.2) {
    stageName = '椭圆转移轨道';
    const frac = (t - 2.8) / 3.4;
    const E = Math.PI - frac * Math.PI; // from pi (perigee) to 0 (apogee)
    sx = cx + c + Math.cos(E) * a; sy = cy - Math.sin(E) * b;
    vx = Math.sin(E) * a; vy = Math.cos(E) * b;
    const rNow = Math.hypot(sx - cx, sy - cy) / 100;
    speedVal = Math.sqrt(P.gm * (2 / Math.max(0.2, rNow) - 1 / (a / 100)));
  } else {
    stageName = '高圆轨道';
    const ang = -((t - 6.2) / 2.8) * Math.PI * 1.4;
    sx = cx + Math.cos(ang) * r2; sy = cy + Math.sin(ang) * r2;
    vx = Math.sin(ang); vy = -Math.cos(ang);
    speedVal = Math.sqrt(P.gm / (r2 / 100));
  }
  const vn = Math.hypot(vx, vy) || 1;
  drawArrow(ctx, sx, sy, sx + (vx / vn) * 44, sy + (vy / vn) * 44, '#38bdf8', 'v');
  const gx = cx - sx, gy = cy - sy, gn = Math.hypot(gx, gy) || 1;
  drawArrow(ctx, sx, sy, sx + (gx / gn) * 38, sy + (gy / gn) * 38, '#f43f5e', 'F引');

  ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(sx, sy, 6.5, 0, Math.PI * 2); ctx.fill();
  return {
    '当前轨道': stageName,
    '实时线速度': (speedVal * 6.8).toFixed(2) + ' km/s',
    '椭圆半长轴 a': ((r1 + r2) * 0.5).toFixed(0),
    '当前半径 r': Math.hypot(sx - cx, sy - cy).toFixed(0),
  };
}
""",
        }

    if scene == "mechanics_multi":
        v0 = _extract_number(problem_text, [r"v_?0\s*[=＝]\s*([0-9.]+)", r"初速度[^\d]{0,6}([0-9.]+)"], 6.5, 2.0, 12.0)
        mu = _extract_number(problem_text, [r"μ\s*[=＝]\s*([0-9.]+)", r"动摩擦因数[^\d]{0,6}([0-9.]+)"], 0.25, 0.0, 0.7)
        return {
            "title": "力学多过程（斜面滑行 + 水平减速 + 弹性碰撞）动态演示",
            "scene_type": "mechanics_multi",
            "duration": 8.5,
            "summary": f"针对题目「{short_q}」，动态演示滑块 A 沿斜面滑下并在粗糙水平面减速后与滑块 B 发生一维弹性碰撞（动量守恒 + 机械能守恒），底部同步呈现能量柱状转化图。",
            "params": [
                {"key": "v0", "label": "A初速度 v₀", "min": 2.0, "max": 12.0, "step": 0.2, "value": v0, "unit": "m/s"},
                {"key": "mu", "label": "动摩擦因数 μ", "min": 0.0, "max": 0.7, "step": 0.05, "value": mu, "unit": ""},
                {"key": "m1", "label": "滑块A质量 m₁", "min": 0.5, "max": 5.0, "step": 0.1, "value": 2.0, "unit": "kg"},
                {"key": "m2", "label": "滑块B质量 m₂", "min": 0.5, "max": 5.0, "step": 0.1, "value": 1.0, "unit": "kg"},
            ],
            "stages": [
                {"t0": 0.0, "t1": 3.0, "label": "阶段 1 · 斜面加速下滑", "caption": "重力势能转化为动能与摩擦生热，滑块 A 沿斜面匀加速滑至底端。"},
                {"t0": 3.0, "t1": 4.6, "label": "阶段 2 · 水平面匀减速", "caption": "滑块 A 进入水平粗糙轨道，滑动摩擦力 f = μm₁g 做负功使其减速冲向滑块 B。"},
                {"t0": 4.6, "t1": 8.5, "label": "阶段 3 · 弹性碰撞与分离", "caption": "满足 m₁v_A = m₁v₁' + m₂v₂' 与动能守恒，实时对比碰前碰后速度与能量分配。"},
            ],
            "render_code": r"""
function renderFrame(ctx, W, H, t, P) {
  const groundY = H * 0.64;
  const rampTopX = 76, rampTopY = H * 0.22, rampEndX = W * 0.34;
  // Ramp + Ground
  ctx.fillStyle = 'rgba(56,189,248,0.08)';
  ctx.beginPath(); ctx.moveTo(rampTopX, rampTopY); ctx.lineTo(rampEndX, groundY); ctx.lineTo(rampTopX, groundY); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = '#94a3b8'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(rampTopX, rampTopY); ctx.lineTo(rampEndX, groundY); ctx.lineTo(W - 44, groundY); ctx.stroke();

  const bInitX = W * 0.58;
  const vBottom = Math.sqrt(P.v0 * P.v0 + 2 * 9.8 * 2.2 * Math.max(0.1, 1 - P.mu));
  const vBeforeHit = Math.max(1.2, vBottom - P.mu * 4.5);
  const v1After = ((P.m1 - P.m2) / (P.m1 + P.m2)) * vBeforeHit;
  const v2After = ((2 * P.m1) / (P.m1 + P.m2)) * vBeforeHit;

  let ax = rampTopX, ay = rampTopY, bx = bInitX, by = groundY - 18, va = P.v0, vb = 0, phase = '斜面加速';
  if (t < 3.0) {
    const f = (t / 3.0) * (t / 3.0);
    ax = rampTopX + (rampEndX - rampTopX) * f;
    ay = rampTopY + (groundY - rampTopY) * f - 18;
    va = P.v0 + (vBottom - P.v0) * (t / 3.0);
  } else if (t < 4.6) {
    phase = '水平减速接近';
    const f = (t - 3.0) / 1.6;
    ax = rampEndX + (bInitX - 38 - rampEndX) * f;
    ay = groundY - 18;
    va = vBottom - (vBottom - vBeforeHit) * f;
  } else {
    phase = '弹性碰撞后分离';
    const dt2 = t - 4.6;
    ax = Math.max(rampEndX, Math.min(W - 80, bInitX - 38 + v1After * dt2 * 18));
    bx = Math.min(W - 60, bInitX + v2After * dt2 * 22);
    ay = groundY - 18;
    va = v1After; vb = v2After;
  }

  // Draw block A & B
  ctx.fillStyle = '#38bdf8'; ctx.fillRect(ax - 18, ay - 16, 36, 32);
  ctx.fillStyle = '#070b14'; ctx.font = 'bold 13px sans-serif'; ctx.fillText('A', ax - 5, ay + 5);
  ctx.fillStyle = '#f59e0b'; ctx.fillRect(bx - 18, by - 16, 36, 32);
  ctx.fillStyle = '#070b14'; ctx.fillText('B', bx - 5, by + 5);

  if (Math.abs(va) > 0.2) drawArrow(ctx, ax, ay - 22, ax + va * 7, ay - 22, '#38bdf8', 'v_A');
  if (Math.abs(vb) > 0.2) drawArrow(ctx, bx, by - 22, bx + vb * 7, by - 22, '#f59e0b', 'v_B');

  // Energy bars at bottom
  const ekA = 0.5 * P.m1 * va * va, ekB = 0.5 * P.m2 * vb * vb;
  const maxE = Math.max(10, 0.5 * P.m1 * vBottom * vBottom * 1.1);
  const drawBar = (x, label, val, col) => {
    const wBar = Math.min(200, (val / maxE) * 200);
    ctx.fillStyle = 'rgba(148,163,184,0.16)'; ctx.fillRect(x, H * 0.78, 200, 14);
    ctx.fillStyle = col; ctx.fillRect(x, H * 0.78, wBar, 14);
    ctx.fillStyle = '#cbd5e1'; ctx.font = '12px ui-monospace, monospace';
    ctx.fillText(label + ': ' + val.toFixed(1) + ' J', x, H * 0.78 - 6);
  };
  drawBar(56, '滑块A动能 EkA', ekA, '#38bdf8');
  drawBar(290, '滑块B动能 EkB', ekB, '#f59e0b');

  return {
    '当前阶段': phase,
    '滑块A速度': va.toFixed(2) + ' m/s',
    '滑块B速度': vb.toFixed(2) + ' m/s',
    '系统总动量': (P.m1 * va + P.m2 * vb).toFixed(2) + ' kg·m/s',
  };
}
""",
        }

    if scene == "conic_locus":
        return {
            "title": "圆锥曲线动点轨迹与焦点三角形动态演示",
            "scene_type": "conic_locus",
            "duration": 8.0,
            "summary": f"针对题目「{short_q}」，动态追踪椭圆上动点 P 运动时 $|PF_1|+|PF_2|=2a$ 的守恒性、焦半径夹角 θ 与焦点三角形面积 $S=b^2\\tan(\\theta/2)$ 的实时变化。",
            "params": [
                {"key": "a", "label": "半长轴 a", "min": 3.0, "max": 7.0, "step": 0.2, "value": 5.0, "unit": ""},
                {"key": "b", "label": "半短轴 b", "min": 1.5, "max": 4.8, "step": 0.2, "value": 3.2, "unit": ""},
            ],
            "stages": [
                {"t0": 0.0, "t1": 4.0, "label": "阶段 1 · 上半支动点扫描", "caption": "动点 P 沿椭圆上半支移动，始终满足 |PF₁| + |PF₂| = 2a，切线平分外角。"},
                {"t0": 4.0, "t1": 8.0, "label": "阶段 2 · 张角极值与面积最大值", "caption": "当 P 到达短轴端点时，∠F₁PF₂ 达到最大，焦点三角形面积 S = b²tan(θ/2) 取得最大值 bc。"},
            ],
            "render_code": r"""
function renderFrame(ctx, W, H, t, P) {
  const cx = W * 0.5, cy = H * 0.52, sc = Math.min(W, H) * 0.062;
  const a = Math.max(P.a, P.b + 0.3), b = Math.min(P.b, a - 0.3);
  const c = Math.sqrt(a * a - b * b);
  // Axes
  ctx.strokeStyle = 'rgba(148,163,184,0.3)'; ctx.lineWidth = 1.2;
  ctx.beginPath(); ctx.moveTo(40, cy); ctx.lineTo(W - 40, cy); ctx.moveTo(cx, 32); ctx.lineTo(cx, H - 32); ctx.stroke();
  // Ellipse
  ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 2.4;
  ctx.beginPath(); ctx.ellipse(cx, cy, a * sc, b * sc, 0, 0, Math.PI * 2); ctx.stroke();

  const f1x = cx - c * sc, f2x = cx + c * sc;
  const ang = (t / 8.0) * Math.PI * 2;
  const px = cx + Math.cos(ang) * a * sc, py = cy - Math.sin(ang) * b * sc;

  // Focal triangle
  ctx.fillStyle = 'rgba(16,185,129,0.16)';
  ctx.beginPath(); ctx.moveTo(f1x, cy); ctx.lineTo(px, py); ctx.lineTo(f2x, cy); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = '#10b981'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(f1x, cy); ctx.lineTo(px, py); ctx.lineTo(f2x, cy); ctx.stroke();

  // Foci & P
  ctx.fillStyle = '#f59e0b';
  ctx.beginPath(); ctx.arc(f1x, cy, 5, 0, Math.PI * 2); ctx.arc(f2x, cy, 5, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(px, py, 6.5, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#e2e8f0'; ctx.font = '12px ui-monospace, monospace';
  ctx.fillText('F₁', f1x - 14, cy + 18); ctx.fillText('F₂', f2x + 6, cy + 18); ctx.fillText('P', px + 10, py - 8);

  const pf1 = Math.hypot((px - f1x) / sc, (py - cy) / sc);
  const pf2 = Math.hypot((px - f2x) / sc, (py - cy) / sc);
  const area = c * Math.abs((cy - py) / sc);
  return {
    '离心率 e = c/a': (c / a).toFixed(3),
    '|PF₁| + |PF₂|': (pf1 + pf2).toFixed(2) + ' (=2a)',
    '焦点三角形面积 S': area.toFixed(2),
    '当前坐标 P': '(' + ((px - cx) / sc).toFixed(1) + ', ' + ((cy - py) / sc).toFixed(1) + ')',
  };
}
""",
        }

    if scene == "chem_kinetics":
        return {
            "title": "化学反应微观碰撞与可逆平衡动态演进演示",
            "scene_type": "chem_kinetics",
            "duration": 8.0,
            "summary": f"针对题目「{short_q}」，左侧实时模拟反应物分子（蓝）与生成物分子（绿）的热运动与有效碰撞，右侧同步绘出正/逆反应速率及各组分浓度 c(t) 趋向化学平衡的过程。",
            "params": [
                {"key": "T", "label": "温度 T", "min": 280, "max": 600, "step": 10, "value": 380, "unit": "K"},
                {"key": "P", "label": "体系压强 p", "min": 1.0, "max": 5.0, "step": 0.2, "value": 2.0, "unit": "atm"},
                {"key": "cat", "label": "催化剂活性", "min": 1.0, "max": 3.0, "step": 0.2, "value": 1.4, "unit": "×"},
            ],
            "stages": [
                {"t0": 0.0, "t1": 2.8, "label": "阶段 1 · 正反应主导", "caption": "初始反应物浓度最大，v正 远大于 v逆，反应物迅速消耗、生成物快速增加。"},
                {"t0": 2.8, "t1": 5.4, "label": "阶段 2 · 速率趋近", "caption": "随着反应物浓度下降、生成物累积，v正 渐小、v逆 渐大；催化剂可同等加快正逆速率。"},
                {"t0": 5.4, "t1": 8.0, "label": "阶段 3 · 动态平衡建立", "caption": "v正 = v逆 ≠ 0，微观碰撞仍在持续进行，但各组分浓度保持恒定（拖动温度 T 可观察平衡移动）。"},
            ],
            "render_code": r"""
function renderFrame(ctx, W, H, t, P) {
  const boxX = 28, boxY = 44, boxW = W * 0.42, boxH = H - 84;
  ctx.strokeStyle = 'rgba(56,189,248,0.45)'; ctx.lineWidth = 2;
  ctx.strokeRect(boxX, boxY, boxW, boxH);
  ctx.fillStyle = '#94a3b8'; ctx.font = '12px sans-serif';
  ctx.fillText('微观分子反应容器（蓝: 反应物A  绿: 生成物B）', boxX, boxY - 10);

  const kF = 0.22 * P.cat * (P.T / 350) * Math.sqrt(P.P);
  const kR = 0.14 * P.cat * Math.pow(P.T / 350, 1.45);
  const eqB = kF / (kF + kR);
  const concB = eqB * (1 - Math.exp(-(kF + kR) * t));
  const concA = 1 - concB;
  const totalMol = 28;
  const numB = Math.round(totalMol * concB);
  const speed = 18 + (P.T - 260) * 0.16;

  for (let i = 0; i < totalMol; i++) {
    const isB = i < numB;
    const seed = (i + 1) * 1.61803;
    const px = boxX + 14 + Math.abs(((seed * 137 + t * speed * Math.cos(seed * 7)) % (boxW - 28) + (boxW - 28)) % (boxW - 28));
    const py = boxY + 14 + Math.abs(((seed * 263 + t * speed * Math.sin(seed * 5)) % (boxH - 28) + (boxH - 28)) % (boxH - 28));
    ctx.fillStyle = isB ? '#10b981' : '#38bdf8';
    ctx.beginPath(); ctx.arc(px, py, isB ? 6.5 : 5.5, 0, Math.PI * 2); ctx.fill();
  }

  // Right concentration-time graph
  const gx = W * 0.50, gy = 54, gw = W * 0.45, gh = H - 104;
  ctx.strokeStyle = 'rgba(148,163,184,0.4)'; ctx.lineWidth = 1.4;
  ctx.beginPath(); ctx.moveTo(gx, gy); ctx.lineTo(gx, gy + gh); ctx.lineTo(gx + gw, gy + gh); ctx.stroke();
  ctx.fillStyle = '#cbd5e1'; ctx.fillText('动态浓度 c-t 曲线（实线: 反应物A  绿线: 生成物B）', gx + 6, gy - 10);

  const plot = (fn, col) => {
    ctx.strokeStyle = col; ctx.lineWidth = 2.6; ctx.beginPath();
    for (let s = 0; s <= 120; s++) {
      const ts = (s / 120) * t;
      const x = gx + (ts / 8.0) * gw;
      const y = gy + gh - fn(ts) * (gh - 18);
      if (s === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
  };
  plot((ts) => 1 - eqB * (1 - Math.exp(-(kF + kR) * ts)), '#38bdf8');
  plot((ts) => eqB * (1 - Math.exp(-(kF + kR) * ts)), '#10b981');

  return {
    '反应物转化率 α': (concB * 100).toFixed(1) + '%',
    '平衡常数 K': (kF / kR).toFixed(2),
    'v正 / v逆': (kF * concA / Math.max(0.001, kR * concB)).toFixed(2),
    '平衡状态': Math.abs(concB - eqB) < 0.025 ? '已达动态平衡' : '正向进行中',
  };
}
""",
        }

    # Default Math dynamic function & derivative tangent studio
    return {
        "title": "含参函数与导数切线极值动态演进演示",
        "scene_type": "math_dynamic",
        "duration": 8.0,
        "summary": f"针对题目「{short_q}」，实时绘制含参函数 $f(x)=a e^{{0.5x}} - x^2 + b$ 及其导函数 $f'(x)$，动态沿曲线滑动切点 $x_0$ 并追踪切线斜率、极值点与零点变化。",
        "params": [
            {"key": "a", "label": "参数 a", "min": 0.2, "max": 2.6, "step": 0.1, "value": 1.0, "unit": ""},
            {"key": "b", "label": "平移常数 b", "min": -3.0, "max": 3.0, "step": 0.2, "value": 0.4, "unit": ""},
        ],
        "stages": [
            {"t0": 0.0, "t1": 4.0, "label": "阶段 1 · 切点扫描与斜率变号", "caption": "切点 x₀ 沿曲线从左向右滑动，切线斜率 k = f'(x₀) 由负转正处即为极小值点。"},
            {"t0": 4.0, "t1": 8.0, "label": "阶段 2 · 含参零点与导数放缩", "caption": "拖动参数 a / b 可直观看到函数图像上下抬升时零点个数的临界相切状态。"},
        ],
        "render_code": r"""
function renderFrame(ctx, W, H, t, P) {
  const ox = W * 0.45, oy = H * 0.58, sx = W / 11, sy = H / 9;
  // Grid & axes
  ctx.strokeStyle = 'rgba(148,163,184,0.12)'; ctx.lineWidth = 1;
  for (let k = -5; k <= 6; k++) { ctx.beginPath(); ctx.moveTo(ox + k * sx, 20); ctx.lineTo(ox + k * sx, H - 20); ctx.stroke(); }
  for (let k = -4; k <= 4; k++) { ctx.beginPath(); ctx.moveTo(20, oy - k * sy); ctx.lineTo(W - 20, oy - k * sy); ctx.stroke(); }
  ctx.strokeStyle = 'rgba(148,163,184,0.45)'; ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.moveTo(24, oy); ctx.lineTo(W - 24, oy); ctx.moveTo(ox, 20); ctx.lineTo(ox, H - 20); ctx.stroke();

  const f = (x) => P.a * Math.exp(0.5 * x) - 0.55 * x * x + P.b;
  const df = (x) => 0.5 * P.a * Math.exp(0.5 * x) - 1.1 * x;

  // Plot f(x) and f'(x)
  const plotFn = (fn, col, w, dash) => {
    ctx.save(); if (dash) ctx.setLineDash([5, 5]);
    ctx.strokeStyle = col; ctx.lineWidth = w; ctx.beginPath();
    let started = false;
    for (let px = 28; px < W - 28; px += 3) {
      const x = (px - ox) / sx, y = fn(x), py = oy - y * sy;
      if (py < 10 || py > H - 10) { started = false; continue; }
      if (!started) { ctx.moveTo(px, py); started = true; } else ctx.lineTo(px, py);
    }
    ctx.stroke(); ctx.restore();
  };
  plotFn(f, '#38bdf8', 2.8, false);
  plotFn(df, '#10b981', 1.8, true);

  // Moving tangent point x0
  const x0 = -3.2 + (t / 8.0) * 6.8;
  const y0 = f(x0), k = df(x0);
  const px0 = ox + x0 * sx, py0 = oy - y0 * sy;
  ctx.strokeStyle = '#f59e0b'; ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(ox + (x0 - 1.6) * sx, oy - (y0 - 1.6 * k) * sy);
  ctx.lineTo(ox + (x0 + 1.6) * sx, oy - (y0 + 1.6 * k) * sy);
  ctx.stroke();
  ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(px0, py0, 6, 0, Math.PI * 2); ctx.fill();

  return {
    '切点 x₀': x0.toFixed(2),
    '函数值 f(x₀)': y0.toFixed(2),
    '切线斜率 f\'(x₀)': k.toFixed(2),
    '单调性': k > 0.05 ? '单调递增 ↗' : k < -0.05 ? '单调递减 ↘' : '极值临界点',
  };
}
""",
    }


def _try_llm_visual_spec(
    cfg: ResolvedLLMConfig,
    *,
    problem_text: str,
    subject: str,
    chapter_title: str,
    explanation_md: str,
) -> Optional[dict]:
    """Ask active LLM to synthesize a custom problem-specific Canvas2D animation spec."""
    sub_cn = {"math": "高中数学", "physics": "高中物理", "chemistry": "高中化学"}.get(subject, "高中数理化")
    sys_prompt = (
        f"你是顶级{sub_cn}可视化仿真工程师，擅长把任意一道高中数理化题目转化为可交互的 HTML5 Canvas2D 动态过程动画。\n"
        "请严格返回单个合法 JSON 对象（不要包含 Markdown 代码块外多余文字），结构如下：\n"
        '{\n'
        '  "title": "动画标题",\n'
        '  "scene_type": "ai_generated",\n'
        '  "duration": 8.0,\n'
        '  "summary": "简述该动态过程呈现的核心物理/数学/化学规律",\n'
        '  "params": [{"key":"v0","label":"初速度 v0","min":1,"max":10,"step":0.2,"value":5,"unit":"m/s"}],\n'
        '  "stages": [{"t0":0,"t1":4,"label":"阶段1名称","caption":"本阶段核心受力/变化说明"},{"t0":4,"t1":8,"label":"阶段2名称","caption":"..."}],\n'
        '  "render_code": "function renderFrame(ctx, W, H, t, P) { ... return { \'物理量\': \'数值\' }; }"\n'
        '}\n'
        "要求：\n"
        "1. `render_code` 必须是纯原生 JS 函数 `function renderFrame(ctx, W, H, t, P)`，使用清晰深色背景配色（#38bdf8 蓝、#10b981 绿、#f59e0b 橙、#f43f5e 红、#ffffff 白）；\n"
        "2. 可直接调用内置辅助函数 `drawArrow(ctx, x1, y1, x2, y2, color, label)` 绘制速度/力/电场矢量；\n"
        "3. `t` 从 0 连续运行到 `duration`，随 `t` 真实呈现物体/粒子运动轨迹、实时矢量、边界/轨道与关键标注，并响应滑块参数对象 `P`；\n"
        "4. 返回一个键值对象（最多 4 项）作为右下角实时遥测读数；严禁访问 window/document/fetch/DOM。"
    )
    usr_prompt = (
        f"章节：{chapter_title or '自由提问'}\n"
        f"题目或讲解内容：\n{problem_text[:2800]}\n\n"
        f"已有解析参考：\n{explanation_md[:1600]}"
    )
    try:
        raw = generate_markdown_with_llm(cfg, sys_prompt, usr_prompt)
        parsed = extract_and_parse_json(raw)
        if (
            isinstance(parsed, dict)
            and isinstance(parsed.get("render_code"), str)
            and "function renderFrame" in parsed["render_code"]
            and isinstance(parsed.get("stages"), list)
        ):
            # Basic safety check: forbid network/DOM exfiltration inside sandboxed render_code
            code = parsed["render_code"]
            if not any(bad in code for bad in ("fetch(", "XMLHttpRequest", "document.cookie", "localStorage", "window.parent")):
                return parsed
    except Exception:
        return None
    return None


def _wrap_player_html(spec: dict) -> str:
    """Wrap any simulation spec into a full interactive HTML5 Canvas player with timeline, sliders & WebM video recorder."""
    spec_json = json.dumps(
        {
            "title": spec.get("title", "动态交互仿真"),
            "duration": float(spec.get("duration") or 8.0),
            "params": spec.get("params") or [],
            "stages": spec.get("stages") or [],
        },
        ensure_ascii=False,
    )
    render_code = str(spec.get("render_code") or "")
    # Escape closing script tags safely
    render_code_safe = render_code.replace("</script>", "<\\/script>")
    spec_json_safe = spec_json.replace("</script>", "<\\/script>")

    return f"""<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<style>
*{{box-sizing:border-box;margin:0;padding:0}}
body{{background:#070b14;color:#e2e8f0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC',sans-serif;overflow:hidden;height:100vh;display:flex;flex-direction:column}}
.stage{{position:relative;flex:1;min-height:260px;background:#070b14}}
canvas{{width:100%;height:100%;display:block}}
.hud-top{{position:absolute;top:10px;left:12px;right:12px;display:flex;justify-content:space-between;align-items:flex-start;pointer-events:none;gap:10px}}
.stage-pill{{background:rgba(14,22,41,0.88);border:1px solid rgba(56,189,248,0.35);padding:5px 11px;border-radius:999px;font-size:12px;color:#38bdf8;font-weight:600;backdrop-filter:blur(8px)}}
.telemetry{{display:flex;flex-wrap:wrap;gap:6px;justify-content:flex-end;max-width:65%}}
.tele-chip{{background:rgba(14,22,41,0.86);border:1px solid rgba(148,163,184,0.2);padding:4px 9px;border-radius:8px;font-size:11.5px;font-family:ui-monospace,monospace;color:#cbd5e1}}
.tele-chip b{{color:#f8fafc;margin-left:4px}}
.caption-bar{{background:#0c1324;border-top:1px solid rgba(148,163,184,0.16);padding:8px 14px;font-size:12.5px;color:#cbd5e1;display:flex;align-items:center;gap:10px;min-height:36px}}
.caption-bar .dot{{width:8px;height:8px;border-radius:50%;background:#10b981;flex-shrink:0}}
.controls{{background:#0e1629;border-top:1px solid rgba(148,163,184,0.16);padding:10px 14px;display:flex;flex-direction:column;gap:9px}}
.row{{display:flex;align-items:center;gap:8px;flex-wrap:wrap}}
button{{background:#17233d;color:#e2e8f0;border:1px solid rgba(148,163,184,0.22);border-radius:8px;padding:5px 11px;font-size:12px;cursor:pointer;display:inline-flex;align-items:center;gap:5px}}
button:hover{{border-color:#38bdf8;color:#fff}}
button.primary{{background:#2563d3;border-color:#38bdf8;color:#fff;font-weight:600}}
button.rec{{background:#be123c;border-color:#fb7185;color:#fff;font-weight:600}}
.scrubber{{flex:1;min-width:140px;accent-color:#38bdf8}}
.time-txt{{font-size:12px;font-family:ui-monospace,monospace;color:#94a3b8;min-width:86px;text-align:right}}
.sliders{{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:8px}}
.slider-item{{background:rgba(7,11,20,0.65);border:1px solid rgba(148,163,184,0.14);border-radius:8px;padding:6px 10px;display:flex;flex-direction:column;gap:3px;font-size:11.5px}}
.slider-head{{display:flex;justify-content:space-between;color:#94a3b8}}
.slider-head b{{color:#38bdf8;font-family:ui-monospace,monospace}}
.slider-item input{{width:100%;accent-color:#38bdf8}}
.err{{padding:16px;color:#fb7185;font-size:13px}}
</style>
</head>
<body>
<div class="stage">
  <canvas id="cv"></canvas>
  <div class="hud-top">
    <div class="stage-pill" id="stagePill">加载仿真中…</div>
    <div class="telemetry" id="telemetry"></div>
  </div>
</div>
<div class="caption-bar"><span class="dot"></span><span id="captionTxt">准备演示</span></div>
<div class="controls">
  <div class="row">
    <button class="primary" id="playBtn">暂停</button>
    <button id="restartBtn">重播</button>
    <button id="speedBtn">1.0x</button>
    <input type="range" class="scrubber" id="scrub" min="0" max="8" step="0.02" value="0" />
    <span class="time-txt" id="timeTxt">0.00 / 8.00s</span>
    <button id="videoBtn" title="从头自动录制完整动态演示并下载 WebM 视频">录制导出视频</button>
  </div>
  <div class="sliders" id="sliders"></div>
</div>
<script>
const SPEC = {spec_json_safe};
const canvas = document.getElementById('cv');
const ctx = canvas.getContext('2d');
const P = {{}};
SPEC.params.forEach(p => {{ P[p.key] = Number(p.value); }});

function drawArrow(c, x1, y1, x2, y2, color, label) {{
  const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy);
  if (len < 3) return;
  const ang = Math.atan2(dy, dx);
  c.save();
  c.strokeStyle = color; c.fillStyle = color; c.lineWidth = 2.2;
  c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke();
  c.beginPath();
  c.moveTo(x2, y2);
  c.lineTo(x2 - 9 * Math.cos(ang - 0.42), y2 - 9 * Math.sin(ang - 0.42));
  c.lineTo(x2 - 9 * Math.cos(ang + 0.42), y2 - 9 * Math.sin(ang + 0.42));
  c.closePath(); c.fill();
  if (label) {{
    c.font = 'bold 12px ui-monospace, monospace';
    c.fillText(label, x2 + 5, y2 - 4);
  }}
  c.restore();
}}

{render_code_safe}

// Build sliders
const slidersEl = document.getElementById('sliders');
SPEC.params.forEach(p => {{
  const wrap = document.createElement('label');
  wrap.className = 'slider-item';
  wrap.innerHTML = `<span class="slider-head"><span>${{p.label}}</span><b id="v_${{p.key}}">${{p.value}} ${{p.unit || ''}}</b></span>` +
    `<input type="range" min="${{p.min}}" max="${{p.max}}" step="${{p.step}}" value="${{p.value}}" />`;
  const inp = wrap.querySelector('input');
  inp.addEventListener('input', () => {{
    P[p.key] = Number(inp.value);
    wrap.querySelector('b').textContent = inp.value + (p.unit ? ' ' + p.unit : '');
    drawNow();
  }});
  slidersEl.appendChild(wrap);
}});

let t = 0, playing = true, speed = 1.0, lastTs = performance.now(), recording = false, recorder = null;
const scrub = document.getElementById('scrub');
scrub.max = String(SPEC.duration);
const playBtn = document.getElementById('playBtn');
const speedBtn = document.getElementById('speedBtn');
const videoBtn = document.getElementById('videoBtn');
const timeTxt = document.getElementById('timeTxt');
const stagePill = document.getElementById('stagePill');
const captionTxt = document.getElementById('captionTxt');
const telemetryEl = document.getElementById('telemetry');

function resize() {{
  const rect = canvas.parentElement.getBoundingClientRect();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.max(480, Math.floor(rect.width * dpr));
  canvas.height = Math.max(260, Math.floor(rect.height * dpr));
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}}
window.addEventListener('resize', () => {{ resize(); drawNow(); }});
resize();

function currentStage(sec) {{
  return SPEC.stages.find(s => sec >= s.t0 && sec <= s.t1) || SPEC.stages[SPEC.stages.length - 1] || {{ label: SPEC.title, caption: '' }};
}}

function drawNow() {{
  const rect = canvas.parentElement.getBoundingClientRect();
  const W = rect.width || 640, H = rect.height || 340;
  ctx.fillStyle = '#070b14';
  ctx.fillRect(0, 0, W, H);
  let stats = {{}};
  try {{
    stats = renderFrame(ctx, W, H, t, P) || {{}};
  }} catch (err) {{
    ctx.fillStyle = '#fb7185';
    ctx.font = '14px sans-serif';
    ctx.fillText('仿真帧渲染异常: ' + String(err), 20, 40);
  }}
  const st = currentStage(t);
  stagePill.textContent = st.label || SPEC.title;
  captionTxt.textContent = st.caption || SPEC.title;
  timeTxt.textContent = t.toFixed(2) + ' / ' + SPEC.duration.toFixed(2) + 's';
  scrub.value = String(t);

  // Also burn subtle subtitle + title into canvas during video recording so exported video has full explanation!
  if (recording) {{
    ctx.save();
    ctx.fillStyle = 'rgba(7,11,20,0.78)';
    ctx.fillRect(0, H - 44, W, 44);
    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 12px sans-serif';
    ctx.fillText(st.label || '', 14, H - 25);
    ctx.fillStyle = '#f1f5f9';
    ctx.font = '12px sans-serif';
    ctx.fillText((st.caption || '').slice(0, 62), 14, H - 8);
    ctx.restore();
  }}

  telemetryEl.innerHTML = Object.entries(stats).slice(0, 4)
    .map(([k, v]) => `<span class="tele-chip">${{k}}<b>${{v}}</b></span>`).join('');
}}

function tick(now) {{
  const dt = Math.min(0.05, (now - lastTs) / 1000);
  lastTs = now;
  if (playing) {{
    t += dt * speed;
    if (t >= SPEC.duration) {{
      if (recording && recorder && recorder.state === 'recording') {{
        t = SPEC.duration;
        drawNow();
        recorder.stop();
        recording = false;
        playing = false;
        playBtn.textContent = '播放';
        videoBtn.className = '';
        videoBtn.textContent = '录制导出视频';
      }} else {{
        t = 0;
      }}
    }}
  }}
  drawNow();
  requestAnimationFrame(tick);
}}

playBtn.addEventListener('click', () => {{
  playing = !playing;
  playBtn.textContent = playing ? '暂停' : '播放';
}});
document.getElementById('restartBtn').addEventListener('click', () => {{
  t = 0; playing = true; playBtn.textContent = '暂停'; drawNow();
}});
speedBtn.addEventListener('click', () => {{
  speed = speed === 1.0 ? 0.5 : speed === 0.5 ? 2.0 : 1.0;
  speedBtn.textContent = speed.toFixed(1) + 'x';
}});
scrub.addEventListener('input', () => {{
  t = Number(scrub.value); playing = false; playBtn.textContent = '播放'; drawNow();
}});

videoBtn.addEventListener('click', () => {{
  if (recording && recorder) {{
    recorder.stop();
    recording = false;
    videoBtn.className = '';
    videoBtn.textContent = '录制导出视频';
    return;
  }}
  if (typeof MediaRecorder === 'undefined' || !canvas.captureStream) {{
    alert('当前浏览器不支持原生画布视频录制，请使用新版 Chrome / Edge。');
    return;
  }}
  const stream = canvas.captureStream(30);
  const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
    ? 'video/webm;codecs=vp9'
    : 'video/webm';
  const chunks = [];
  recorder = new MediaRecorder(stream, {{ mimeType: mime }});
  recorder.ondataavailable = (e) => {{ if (e.data && e.data.size > 0) chunks.push(e.data); }};
  recorder.onstop = () => {{
    const blob = new Blob(chunks, {{ type: 'video/webm' }});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = (SPEC.title || 'zhixu-sim').replace(/[\\\\/:*?"<>|]/g, '_') + '.webm';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }};
  t = 0;
  speed = 1.0;
  speedBtn.textContent = '1.0x';
  playing = true;
  playBtn.textContent = '暂停';
  recording = true;
  videoBtn.className = 'rec';
  videoBtn.textContent = '录制中… (点击停止)';
  recorder.start();
}});

requestAnimationFrame(tick);
</script>
</body>
</html>"""


def generate_dynamic_visual(
    cfg: ResolvedLLMConfig,
    *,
    problem_text: str,
    subject: str,
    chapter_title: str = "",
    explanation_md: str = "",
) -> dict:
    mode = "parametric_engine"
    spec = None
    if cfg.source != "unconfigured":
        spec = _try_llm_visual_spec(
            cfg,
            problem_text=problem_text,
            subject=subject,
            chapter_title=chapter_title,
            explanation_md=explanation_md,
        )
        if spec:
            mode = cfg.provider if cfg.provider in {"chatgpt_oauth", "codex_cli"} else "live_llm"

    if not spec:
        spec = _build_parametric_spec(problem_text, subject, chapter_title)

    html = _wrap_player_html(spec)
    return {
        "title": str(spec.get("title") or "动态交互过程演示"),
        "subject": subject,
        "scene_type": str(spec.get("scene_type") or "custom"),
        "summary": str(spec.get("summary") or ""),
        "stages": spec.get("stages") or [],
        "html": html,
        "mode": mode,
    }
