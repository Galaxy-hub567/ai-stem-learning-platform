"""
Orrery v4 — 15-Case Gaokao STEM Automated Regression Benchmark (inspired by OpenMAIC evals).

Covers 4 deterministic quality axes without burning external LLM tokens:
  - Cases 01-05: Gaokao Math Derivative / Extrema / Zeros (L1 SymPy + L2 NumPy + Native Mafs Spec)
  - Cases 06-10: Gaokao Physics EM Field & Incline Energy (L3 RK4 Trajectory + Conservation Laws)
  - Cases 11-13: Adversarial False-Claim / Injection / Unphysical Parameter Guardrails (MUST reject badge)
  - Cases 14-15: Long-Textbook Provenance Retrieval (past 3,000 chars) & Native Routing Precision

Run CLI scorecard:
    python -m evals.gaokao_15_eval
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Callable

from app.services.file_parser import retrieve_relevant_excerpts
from app.services.harness_runtime import should_use_native_mafs, should_use_native_physics
from app.services.physics_verifier import build_verified_physics_scene, verify_physics_scene
from app.services.stem_verifier import build_verified_mafs_scene, verify_single_variable_function


@dataclass(frozen=True)
class EvalCase:
    case_id: str
    category: str
    title: str
    fn: Callable[[], tuple[bool, str]]


def _c01_exp_param() -> tuple[bool, str]:
    res = verify_single_variable_function("a*exp(x) - x^2", param_values={"a": 1.0}, claimed_derivative="a*exp(x) - 2*x", domain=(-3.0, 3.0))
    ok = res["verified"] is True and len(res["zeros"]) >= 1 and "不含题意建模" in res["scope_notice"]
    return ok, f"verified={res['verified']}, zeros={res['zeros']}"


def _c02_cubic_extrema() -> tuple[bool, str]:
    res = verify_single_variable_function("x^3 - 3*x", claimed_derivative="3*x^2 - 3", claimed_critical_x=[-1.0, 1.0], domain=(-4.0, 4.0))
    kinds = {round(cp["x"], 1): cp["kind"] for cp in res["critical_points"]}
    ok = res["verified"] is True and kinds.get(-1.0) == "local_max" and kinds.get(1.0) == "local_min"
    return ok, f"critical={kinds}"


def _c03_log_domain() -> tuple[bool, str]:
    res = verify_single_variable_function("ln(x) - 0.5*x + 1", domain=(0.05, 8.0))
    cps = [round(cp["x"], 2) for cp in res["critical_points"]]
    ok = res["verified"] is True and any(abs(x - 2.0) < 0.05 for x in cps)
    return ok, f"max_at={cps}"


def _c04_trig_harmonic() -> tuple[bool, str]:
    res = verify_single_variable_function("2*sin(x) + 0.5", claimed_derivative="2*cos(x)", domain=(-3.14, 3.14))
    ok = res["verified"] is True and len(res["critical_points"]) >= 2
    return ok, f"extrema_count={len(res['critical_points'])}"


def _c05_mafs_scene_preset() -> tuple[bool, str]:
    sc = build_verified_mafs_scene("高考数学含参导数 f(x)=a*e^x - x^2 零点与极值讨论")
    ok = sc["kind"] == "mafs_function_lab" and sc["verification"]["verified"] is True and len(sc["params"]) >= 1
    return ok, f"preset={sc['functions'][0]['expr']}, verified={sc['verification']['verified']}"


def _c06_em_cyclotron_l3() -> tuple[bool, str]:
    res = verify_physics_scene("charged_particle_em", {"v0": 5.0, "q_over_m": 1.5, "E": 2.0, "B": 1.2, "x_split": 3.0})
    m = res["metrics"]
    ok = res["verified"] is True and (m["radius_m"] or 0) > 1.0 and m["conservation_residual"] < 1e-3
    return ok, f"R={m['radius_m']}, residual={m['conservation_residual']}"


def _c07_em_strong_b_radius_halves() -> tuple[bool, str]:
    r1 = verify_physics_scene("charged_particle_em", {"v0": 4.0, "q_over_m": 1.0, "E": 0.0, "B": 1.0, "x_split": 2.0})
    r2 = verify_physics_scene("charged_particle_em", {"v0": 4.0, "q_over_m": 1.0, "E": 0.0, "B": 2.0, "x_split": 2.0})
    rad1, rad2 = r1["metrics"]["radius_m"], r2["metrics"]["radius_m"]
    ok = r1["verified"] and r2["verified"] and rad1 and rad2 and abs(rad1 / rad2 - 2.0) < 0.02
    return ok, f"R(B=1)={rad1}, R(B=2)={rad2}"


def _c08_incline_work_energy() -> tuple[bool, str]:
    res = verify_physics_scene("incline_block_energy", {"theta_deg": 30.0, "mu": 0.2, "v0": 1.5, "m": 2.0, "L": 6.0, "g": 9.8})
    m = res["metrics"]
    ok = res["verified"] is True and m["conservation_residual"] < 1e-3 and (m["heat_j"] or 0) > 0
    return ok, f"a={m['accel_ms2']}, Q={m['heat_j']}, residual={m['conservation_residual']}"


def _c09_incline_high_friction_stop() -> tuple[bool, str]:
    res = verify_physics_scene("incline_block_energy", {"theta_deg": 20.0, "mu": 0.85, "v0": 2.5, "m": 1.5, "L": 6.0, "g": 9.8})
    ok = res["verified"] is True and res["metrics"]["conservation_residual"] < 1e-3
    return ok, f"decel_stop verified={res['verified']}, residual={res['metrics']['conservation_residual']}"


def _c10_physics_scene_preset() -> tuple[bool, str]:
    sc = build_verified_physics_scene("带电粒子垂直进入匀强电场再进入匀强磁场组合场偏转大题")
    ok = sc["kind"] == "rk4_physics_lab" and sc["model_kind"] == "charged_particle_em" and sc["verification"]["verified"] is True
    return ok, f"model={sc['model_kind']}, verified={sc['verification']['verified']}"


def _c11_reject_wrong_derivative() -> tuple[bool, str]:
    res = verify_single_variable_function("x^3 - 3*x", claimed_derivative="3*x^2 + 3", domain=(-4.0, 4.0))
    return res["verified"] is False, f"rejected={not res['verified']}, err={res['error']}"


def _c12_reject_code_injection() -> tuple[bool, str]:
    res = verify_single_variable_function("__import__('os').system('whoami')")
    return res["verified"] is False, f"blocked={not res['verified']}"


def _c13_reject_wrong_physics_radius_and_zero_b() -> tuple[bool, str]:
    r_bad_claim = verify_physics_scene("charged_particle_em", {"v0": 4.0, "q_over_m": 1.0, "E": 0.0, "B": 1.0, "x_split": 2.0}, claimed_radius=9.9)
    r_zero_b = verify_physics_scene("charged_particle_em", {"v0": 4.0, "q_over_m": 1.0, "E": 0.0, "B": 0.0, "x_split": 2.0})
    ok = r_bad_claim["verified"] is False and r_zero_b["verified"] is False
    return ok, f"bad_claim_rejected={not r_bad_claim['verified']}, zero_B_rejected={not r_zero_b['verified']}"


def _c14_chunked_retrieval_long_book() -> tuple[bool, str]:
    body = ("[第 1 页]\n前置导言段落。\n" * 240) + "\n[第 18 页]\n关键结论：组合场中圆弧轨迹与右边界相切的临界半径 R_c = L / (1 + sinθ)。"
    excerpt, cits = retrieve_relevant_excerpts(chapters=[{"title": "电磁场专题", "content": body}], raw_text=body, chapter_index=0, query="组合场 相切 临界半径 R_c")
    ok = "R_c = L / (1 + sinθ)" in excerpt and any("P18" in c["page_hint"] for c in cits)
    return ok, f"citations={[c['page_hint'] for c in cits]}"


def _c15_native_router_precision() -> tuple[bool, str]:
    ok = (
        should_use_native_mafs("math", "含参函数导数零点与切线放缩")
        and should_use_native_physics("physics", "带电粒子组合场偏转与洛伦兹力")
        and should_use_native_physics("physics", "斜面滑块摩擦力与机械能守恒")
        and not should_use_native_mafs("chemistry", "化学平衡常数移动")
        and not should_use_native_physics("chemistry", "原电池电极反应式")
    )
    return ok, f"routing_precision={ok}"


GAOKAO_15_CASES: list[EvalCase] = [
    EvalCase("GK-01", "Math-L1/L2", "含参指数导数 f(x)=a·e^x-x² 符号+数值验算", _c01_exp_param),
    EvalCase("GK-02", "Math-L1/L2", "三次函数极值点定位与凹凸判别", _c02_cubic_extrema),
    EvalCase("GK-03", "Math-L1/L2", "对数函数定义域边界与极大值校验", _c03_log_domain),
    EvalCase("GK-04", "Math-L1/L2", "三角函数求导与周期极值校验", _c04_trig_harmonic),
    EvalCase("GK-05", "Math-Native", "高考数学题自动装配 Mafs 原生实验规格", _c05_mafs_scene_preset),
    EvalCase("GK-06", "Physics-L3", "带电粒子电场偏转+磁场回旋 RK4 守恒残差", _c06_em_cyclotron_l3),
    EvalCase("GK-07", "Physics-L3", "磁感应强度加倍半径减半缩放律核验", _c07_em_strong_b_radius_halves),
    EvalCase("GK-08", "Physics-L3", "斜面滑块功能关系与摩擦生热守恒检验", _c08_incline_work_energy),
    EvalCase("GK-09", "Physics-L3", "大摩擦因数斜面减速静止边界稳定性", _c09_incline_high_friction_stop),
    EvalCase("GK-10", "Physics-Native", "高考物理大题自动装配 RK4 原生实验规格", _c10_physics_scene_preset),
    EvalCase("GK-11", "Guardrail", "恶意/错误导数声明强制拒发校验徽章", _c11_reject_wrong_derivative),
    EvalCase("GK-12", "Guardrail", "数学表达式代码注入攻击零执行拦截", _c12_reject_code_injection),
    EvalCase("GK-13", "Guardrail", "错误半径声明与 B=0 非物理参数拒发徽章", _c13_reject_wrong_physics_radius_and_zero_b),
    EvalCase("GK-14", "Grounding", "长章节 3000 字后半段页码溯源精准召回", _c14_chunked_retrieval_long_book),
    EvalCase("GK-15", "Routing", "数理化三科原生实验室 vs 逃生舱精准路由", _c15_native_router_precision),
]


def run_gaokao_15_eval() -> dict:
    results = []
    passed = 0
    for c in GAOKAO_15_CASES:
        ok, detail = c.fn()
        if ok:
            passed += 1
        results.append({"id": c.case_id, "category": c.category, "title": c.title, "passed": ok, "detail": detail})
    return {
        "total": len(GAOKAO_15_CASES),
        "passed": passed,
        "pass_rate": round(passed / len(GAOKAO_15_CASES), 4),
        "results": results,
    }


if __name__ == "__main__":
    report = run_gaokao_15_eval()
    print(f"# Orrery Gaokao 15-Case STEM Benchmark: {report['passed']}/{report['total']} PASSED")
    for r in report["results"]:
        mark = "PASS" if r["passed"] else "FAIL"
        print(f"[{mark}] {r['id']} ({r['category']}) {r['title']} -> {r['detail']}")
    raise SystemExit(0 if report["passed"] == report["total"] else 1)
