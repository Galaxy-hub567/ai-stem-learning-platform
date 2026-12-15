"""Ideal SI models. The positive slope coordinate points downhill."""
import math

import numpy as np

EM = "charged_particle_em"
SLOPE = "incline_block_energy"
DT = 0.002
NOTICE = "仅校验理想匀强场/刚体假设下的 RK4 轨迹、量纲与守恒律残差，不含复杂题干建模"
# label, SI display unit, default, minimum, maximum, step
FIELDS = {
    EM: {
        "v0": ("初速度", "m/s", 4., 1., 12., .1),
        "q_over_m": ("比荷", "C/kg", 1.5, .2, 5., .1),
        "E": ("电场强度", "N/C", 2., -6., 6., .1),
        "B": ("磁感应强度", "T", 1.2, .2, 4., .1),
        "x_split": ("分界位置", "m", 3., 1., 6., .1),
    },
    SLOPE: {
        "theta_deg": ("倾角 θ", "°", 30., 10., 65., 1.),
        "mu": ("摩擦因数 μ", "", .2, 0., .9, .01),
        "v0": ("初速度", "m/s", 1.5, 0., 10., .1),
        "m": ("质量", "kg", 2., .5, 10., .1),
        "L": ("斜面长", "m", 6., 2., 12., .1),
        "g": ("重力加速度", "m/s²", 9.8, 9.8, 9.8, .1),
    },
}


def _values(kind, params):
    if kind not in FIELDS:
        raise ValueError("不支持的物理模型")
    fields = FIELDS[kind]
    if params is None:
        params = {}
    if not isinstance(params, dict) or params.keys() - fields.keys():
        raise ValueError("参数名称或格式错误")
    values = {}
    for key, (label, unit, default, low, high, _) in fields.items():
        value = params.get(key, default)
        if type(value) not in (float, int) or not low <= value <= high:
            raise ValueError(f"{label} {key} 必须是 {low:g} 至 {high:g} 范围内的有限数值（{unit or '无量纲'}）")
        values[key] = float(value)
    return values


def _rk4(z, h, derivative):
    k1 = derivative(z)
    k2 = derivative(z + h * k1 / 2)
    k3 = derivative(z + h * k2 / 2)
    k4 = derivative(z + h * k3)
    return z + h * (k1 + 2*k2 + 2*k3 + k4) / 6


def _em(p, metrics, check):
    v, split = p["v0"], p["x_split"]
    ay, omega = p["q_over_m"] * p["E"], p["q_over_m"] * p["B"]
    entry = split / v
    z = np.array([0., 0., v, 0.])
    peak = v

    def electric(u):
        return np.array([u[2], u[3], 0., ay])

    def magnetic(u):
        return np.array([u[2], u[3], omega*u[3], -omega*u[2]])

    # Split steps at exact boundary events. After returning, vx is negative.
    t = 0.
    def advance(end, field):
        nonlocal t, z, peak
        while t < end:
            next_t = min(end, t + DT)
            z = _rk4(z, next_t - t, field)
            t = next_t
            peak = max(peak, math.hypot(*z[2:]))
            yield z

    for _ in advance(min(entry, 3.), electric):
        pass
    metrics.update(flight_time_s=3., max_speed_ms=peak)
    if entry >= 3.:
        check("磁场区间", False, "3 秒内没有可供校验的磁场轨迹，请增大初速度或减小分界位置")
        return
    speed = math.hypot(v, ay*entry)
    radius = speed / abs(omega)
    work = abs((z[2:] @ z[2:] - v*v)/2 - ay*z[1]) / max(1., speed**2/2)
    check("电场出口速度", abs(math.hypot(*z[2:]) - speed) < 1e-6, f"{speed:.6g} m/s")
    check("电场动能定理", work < 1e-3, f"残差 {work:.3g}")
    center = np.array([split + ay*entry/omega, z[1] - v/omega])
    back = entry + (math.pi + 2*math.atan2(ay*entry, v)) / omega
    drift = radial = 0.
    for state in advance(min(3., back), magnetic):
        drift = max(drift, abs(math.hypot(*state[2:]) - speed) / max(1., speed))
        radial = max(radial, abs(math.hypot(*(state[:2] - center)) - radius) / radius)
    check("回旋半径", radial < 1e-3, f"R = {radius:.6g} m，相对偏差 {radial:.3g}")
    check("洛伦兹力速率守恒", drift < 1e-3, f"最大相对残差 {drift:.3g}")
    for _ in advance(3., electric):
        pass
    metrics.update(radius_m=radius, exit_speed_ms=speed, max_speed_ms=peak,
                   conservation_residual=float(max(work, drift)))


def _incline(p, metrics, check):
    angle = math.radians(p["theta_deg"])
    m, g, length, v = p["m"], p["g"], p["L"], p["v0"]
    gravity = m*g*math.sin(angle)
    friction = p["mu"]*m*g*math.cos(angle)
    a = g*(math.sin(angle) - p["mu"]*math.cos(angle))
    if abs(a) < 1e-14:
        a = 0.
    # Stable positive root, including uniform motion and an early stop.
    if v == 0 and a <= 0:
        duration = 0.
    elif v*v + 2*a*length < 0:
        duration = -v/a
    else:
        duration = 2*length / (v + math.sqrt(v*v + 2*a*length))
    z = np.array([0., v])
    def derivative(u):
        return np.array([u[1], (gravity - friction)/m])

    # Constant acceleration makes RK4 exact. Collapse repeated identical
    # steps for near-equilibrium inputs with arbitrarily long travel times.
    steps = math.ceil(duration / DT)
    if steps > 100000:
        z = _rk4(z, duration, derivative)
    else:
        for i in range(steps):
            z = _rk4(z, min(DT, duration - i*DT), derivative)
    s, end = map(float, z)
    heat = friction*s
    initial = m*v*v/2 + gravity*length
    residual = abs(m*end*end/2 + gravity*(length-s) + heat - initial) / max(1., initial)
    check("沿斜面加速度", abs(end - v - a*duration) < 1e-6,
          f"下滑时 a = {a:.6g} m/s²" if duration else "静止，沿斜面合力为零")
    check("功能关系", residual < 1e-3, f"动能、势能与摩擦热总量残差 {residual:.3g}")
    metrics.update(accel_ms2=a if duration else 0., flight_time_s=duration,
                   max_speed_ms=max(v, end), heat_j=heat, conservation_residual=residual)


def verify_physics_scene(model_kind: str, params: dict[str, float] | None = None,
                         claimed_radius: float | None = None,
                         claimed_accel: float | None = None) -> dict:
    metrics = dict(radius_m=None, exit_speed_ms=None, accel_ms2=None,
                   conservation_residual=0., flight_time_s=0., max_speed_ms=0., heat_j=None)
    checks = []

    def check(name, passed, detail):
        checks.append(dict(name=name, passed=bool(passed), detail=detail))

    try:
        p = _values(model_kind, params)
        check("参数与量纲", True, "按指定单位校验范围，角度换算为弧度" if model_kind == SLOPE
              else "比荷 × 电场强度为 m/s²，比荷 × 磁感应强度为 s⁻¹")
        (_em if model_kind == EM else _incline)(p, metrics, check)
        for name, claim, key, unit in [
            ("声明半径", claimed_radius, "radius_m", "m"),
            ("声明加速度", claimed_accel, "accel_ms2", "m/s²"),
        ]:
            if claim is None:
                continue
            actual = metrics[key]
            if actual is None or type(claim) not in (float, int) or not math.isfinite(claim):
                check(name, False, "数值无效或当前模型不适用")
            else:
                delta = abs(actual - claim)
                check(name, delta <= min(.05, .02*abs(actual)) + 1e-12,
                      f"声明值 {claim:g}，计算值 {actual:.8g} {unit}")
    except (ValueError, OverflowError) as exc:
        check("物理参数", False, str(exc))
    error = "；".join(f"{c['name']}：{c['detail']}" for c in checks if not c["passed"])
    return dict(level="L3", verified=not error, scope_notice=NOTICE, metrics=metrics,
                checks=checks, error=error or None,
                label="物理约束校验未通过" if error else "物理守恒与轨迹已校验")


def build_verified_physics_scene(topic: str, model_kind: str | None = None,
                                 params: dict[str, float] | None = None,
                                 title: str | None = None, poe_prompt: str | None = None) -> dict:
    if model_kind:
        kind = model_kind
    elif any(k in topic for k in ("磁场", "电场", "洛伦兹", "组合场", "复合场", "带电粒子", "回旋", "类平抛")):
        kind = EM
    elif any(k in topic for k in ("斜面", "滑块", "摩擦", "木块", "倾角", "机械能", "动量", "冲量", "功能关系", "功")):
        kind = SLOPE
    else:
        kind = EM
    values = _values(kind, params)
    slope = kind == SLOPE
    return dict(
        kind="rk4_physics_lab", model_kind=kind,
        title=title or ("斜面上的能量转化" if slope else "带电粒子穿越组合场"),
        subtitle="沿斜面向下为正，观察动能、势能与摩擦热。" if slope else
                 "正电荷水平入射，向上为电场正方向。观察分界线两侧的轨迹。",
        params=[dict(name=k, label=label, unit=unit, value=values[k], min=lo, max=hi, step=step)
                for k, (label, unit, _, lo, hi, step) in FIELDS[kind].items()],
        poe_prompt=poe_prompt or ("先预测增大摩擦因数后滑块能否到达底端。播放并记录三项能量，用动能定理解释，再改变倾角验证。"
            if slope else "先预测磁场加倍后半径和速率如何变化。拖动时间轴观察入场前后，用洛伦兹力做功解释，再改变电场验证。"),
        verification=verify_physics_scene(kind, values),
    )
