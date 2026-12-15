"""Ideal-gas teaching equilibrium and idealized VSEPR structures (Å)."""
from collections import Counter
from copy import deepcopy
import math
import re

import numpy as np

NOTICE = "仅校验理想气体范特霍夫平衡/质量守恒或标准 VSEPR 3D 几何参数，不含复杂非理想溶液建模"
FIELDS = {
    "temp_k": ("温度", "K", 673, 450, 900, 1),
    "pressure_atm": ("总压", "atm", 5, 1, 20, .1),
    "n_n2": ("初始 N₂", "mol", 1, .2, 4, .1),
    "n_h2": ("初始 H₂", "mol", 3, .5, 8, .1),
    "catalyst": ("催化剂倍率", "倍", 1, 1, 4, .1),
}


def _structures():
    result = {}

    def add(key, name, shape, hybrid, polar, angle, elements, xyz, edges, triple):
        atoms = [dict(el=e, x=float(x), y=float(y), z=float(z))
                 for e, (x, y, z) in zip(elements, xyz, strict=True)]
        bonds = [dict(a=a, b=b, order=order) for a, b, order in edges]
        result[key] = (dict(id=key, name=name, formula=key, geometry=shape,
                            hybridization=hybrid, polarity="极性" if polar else "非极性",
                            bond_angle_deg=angle, atoms=atoms, bonds=bonds), triple)

    origin = (0, 0, 0)
    tetra = np.array([[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]]) / math.sqrt(3)
    add("CH4", "甲烷", "正四面体", "sp³", False, 109.5, "CHHHH",
        [origin, *(1.09*tetra)], [(0, i, 1) for i in range(1, 5)], (1, 0, 2))
    a = math.radians(104.5/2)
    add("H2O", "水", "V形", "sp³", True, 104.5, "OHH",
        [origin, *[(s*.958*math.sin(a), .958*math.cos(a), 0) for s in (-1, 1)]],
        [(0, 1, 1), (0, 2, 1)], (1, 0, 2))
    z = math.sqrt((1+2*math.cos(math.radians(107.3)))/3)
    r = math.sqrt(1-z*z)
    add("NH3", "氨气", "三角锥形", "sp³", True, 107.3, "NHHH",
        [origin, *[1.012*np.array([r*math.cos(t), r*math.sin(t), -z])
                   for t in np.arange(3)*2*math.pi/3]],
        [(0, i, 1) for i in range(1, 4)], (1, 0, 2))
    add("CO2", "二氧化碳", "直线形", "sp", False, 180, "OCO",
        [(-1.16, 0, 0), origin, (1.16, 0, 0)], [(0, 1, 2), (1, 2, 2)], (0, 1, 2))
    add("C2H4", "乙烯", "平面形", "sp²", False, 120, "CCHHHH",
        [(-.67, 0, 0), (.67, 0, 0),
         *[(s*1.215, t*.545*math.sqrt(3), 0) for s in (-1, 1) for t in (-1, 1)]],
        [(0, 1, 2), *[(i//2, i+2, 1) for i in range(4)]], (2, 0, 1))
    add("C6H6", "苯", "平面正六边形", "sp²", False, 120, "CCCCCCHHHHHH",
        [(d*math.cos(t), d*math.sin(t), 0) for d in (1.397, 2.487)
         for t in np.arange(6)*math.pi/3],
        [(i, (i+1)%6, 1.5) for i in range(6)] + [(i, i+6, 1) for i in range(6)], (5, 0, 1))
    # Staggered methyl and methylene groups along the C–C axis.
    c = 1.52*tetra[0]
    o = c-1.43*tetra[1]
    u = tetra[1]
    v = np.cross(u, [0, 0, 1])
    v /= np.linalg.norm(v)
    oh = .96*(math.cos(2*a)*u + math.sin(2*a)*v)
    add("C2H5OH", "乙醇", "四面体骨架+羟基", "sp³", True, 109.5, "CCOHHHHHH",
        [origin, c, o, *(1.09*tetra[1:]), *(c-1.09*tetra[2:]), o+oh],
        [(0, 1, 1), (1, 2, 1), (0, 3, 1), (0, 4, 1), (0, 5, 1),
         (1, 6, 1), (1, 7, 1), (2, 8, 1)], (0, 1, 2))
    return result


STRUCTURES = _structures()


def _geometry(key, metrics, check, claim):
    mol, triple = STRUCTURES[key]
    xyz = np.array([[atom[k] for k in "xyz"] for atom in mol["atoms"]])
    elements = [atom["el"] for atom in mol["atoms"]]
    expected = Counter()
    for el, n in re.findall(r"([A-Z][a-z]?)(\d*)", mol["formula"]):
        expected[el] += int(n or 1)
    actual = Counter(elements)
    residual = sum(abs(actual[k]-expected[k]) for k in actual.keys() | expected.keys())
    check("分子式", residual == 0, mol["formula"])
    lengths = []
    targets = {"CH": 1.09, "HO": .96, "HN": 1.012, "CC": 1.52, "CO": 1.43}
    for bond in mol["bonds"]:
        i, j = bond["a"], bond["b"]
        pair = "".join(sorted((elements[i], elements[j])))
        target = {("CC", 2): 1.34, ("CC", 1.5): 1.397, ("CO", 2): 1.16}.get(
            (pair, bond["order"]), targets[pair])
        lengths.append((float(np.linalg.norm(xyz[i]-xyz[j])), target))
    check("三维键长", all(abs(d-t) < .03 for d, t in lengths),
          "、".join(f"{d:.3f}" for d, _ in lengths) + " Å")

    def angle(i, j, k):
        u, v = xyz[i]-xyz[j], xyz[k]-xyz[j]
        cosine = np.dot(u, v)/(np.linalg.norm(u)*np.linalg.norm(v))
        return math.degrees(math.acos(np.clip(cosine, -1, 1)))

    measured = angle(*triple)
    check("特征键角", abs(measured-mol["bond_angle_deg"]) < .1, f"{measured:.3f}°")
    angles = [measured]
    if key == "C2H5OH":
        angles.append(angle(1, 2, 8))
        check("C–O–H 键角", abs(angles[-1]-104.5) < .1, f"{angles[-1]:.3f}°")
    if claim is not None:
        check("键角声明", min(abs(claim-x) for x in angles) <= 1.5+1e-12, f"{claim}°")
    metrics.update(atom_residual=float(residual), bond_angle_deg=measured,
                   **{k: mol[k] for k in ("geometry", "hybridization", "polarity")})


def _equilibrium(p, metrics, check, claim):
    n, h, pressure = p["n_n2"], p["n_h2"], p["pressure_atm"]
    kp = .08*math.exp(92400/8.314*(1/p["temp_k"]-1/673))

    def quotient(x):
        scale = pressure/(n+h-2*x)
        return (2*x*scale)**2 / (((n-x)*scale)*((h-3*x)*scale)**3)

    def solve(multiplier):
        # Scale both rates equally. Their ratio determines equilibrium.
        kf, kr = kp*multiplier, multiplier
        lo, hi = 0., min(n, h/3)
        for _ in range(80):
            mid = (lo+hi)/2
            if mid == lo or mid == hi:
                break
            if h-3*mid <= 0 or quotient(mid) >= kf/kr:
                hi = mid
            else:
                lo = mid
        return lo, kf/kr

    x, ratio = solve(p["catalyst"])
    baseline, k0 = solve(1.)
    a, b, c = n-x, h-3*x, 2*x
    atoms = max(abs(2*a+c-2*n), abs(2*b+3*c-2*h))
    residual = abs(quotient(x)-kp)/max(1e-12, kp)
    metrics.update(kp=kp, conversion_pct=100*x/n, eq_n2=a, eq_h2=b, eq_nh3=c,
                   atom_residual=atoms, mass_action_residual=residual)
    check("质量作用定律", residual < 1e-6, f"相对残差 {residual:.3g}")
    check("氮氢原子守恒", atoms < 1e-9, f"最大残差 {atoms:.3g} mol")
    check("催化剂不改变平衡", abs(ratio-k0) < 1e-12 and abs(x/n-baseline/n) < 1e-12,
          f"正逆速率常数同比放大，τ/τ₀ = {1/p['catalyst']:.4g}")
    if claim is not None:
        check("转化率声明", abs(claim-x/n) <= .02+1e-14, f"计算值 {x/n:.4%}")


def verify_chemistry_scene(model_kind: str, params: dict[str, float] | None = None,
                           molecule_id: str | None = None, claimed_conversion: float | None = None,
                           claimed_angle_deg: float | None = None) -> dict:
    metrics = dict.fromkeys("kp conversion_pct eq_n2 eq_h2 eq_nh3 mass_action_residual bond_angle_deg geometry hybridization polarity".split())
    metrics["atom_residual"] = 0.
    checks = []

    def check(name, passed, detail):
        checks.append(dict(name=name, passed=bool(passed), detail=detail))

    try:
        values = {k: f[2] for k, f in FIELDS.items()} | (params or {})
        for k, value in values.items():
            if (k not in FIELDS or isinstance(value, bool) or not math.isfinite(value)
                    or not FIELDS[k][3] <= value <= FIELDS[k][4]):
                raise ValueError(f"参数超出范围：{k}")
        if model_kind == "equilibrium_shift" and claimed_angle_deg is None:
            _equilibrium(values, metrics, check, claimed_conversion)
        elif model_kind == "molecule_3d" and claimed_conversion is None:
            _geometry("CH4" if molecule_id is None else molecule_id, metrics, check, claimed_angle_deg)
        else:
            raise ValueError("模型或声明类型不匹配")
    except (ValueError, TypeError, KeyError, ArithmeticError) as exc:
        check("化学参数", False, f"无效输入：{exc}")
    error = "；".join(c["name"] + "：" + c["detail"] for c in checks if not c["passed"])
    return dict(level="L3", verified=not error, scope_notice=NOTICE, metrics=metrics,
                checks=checks, error=error or None,
                label="化学约束校验未通过" if error else "化学计量与平衡已校验")


def build_verified_chemistry_scene(topic: str, model_kind: str | None = None,
                                   molecule_id: str | None = None, params: dict[str, float] | None = None,
                                   title: str | None = None, poe_prompt: str | None = None) -> dict:
    text = topic.upper().translate(str.maketrans("₀₁₂₃₄₅₆₇₈₉", "0123456789"))
    aliases = {"酒精": "C2H5OH", "氨": "NH3"}
    for key, (mol, _) in STRUCTURES.items():
        aliases.update({key: key, mol["name"]: key})
    found = next((aliases[s] for s in sorted(aliases, key=len, reverse=True) if s in text), None)
    geometry = re.search("分子|构型|空间|杂化|键角|极性|VSEPR|3D", text)
    reaction = re.search("平衡|速率|勒夏特列|转化率|合成氨|压强|温度|催化剂", text)
    kind = model_kind or ("molecule_3d" if molecule_id or geometry or (found and not reaction)
                          else "equilibrium_shift")
    molecular = kind == "molecule_3d"
    key = molecule_id if molecule_id is not None else found or "CH4"
    badge = verify_chemistry_scene(kind, params, key)
    molecule = None
    if molecular and key in STRUCTURES:
        molecule = deepcopy(STRUCTURES[key][0])
        molecule["catalog"] = [{k: m[k] for k in ("id", "name", "formula")} for m, _ in STRUCTURES.values()]
    sliders = [dict(name=k, label=label, unit=unit, value=(params or {}).get(k, default),
                    min=lo, max=hi, step=step)
               for k, (label, unit, default, lo, hi, step) in FIELDS.items()]
    return dict(kind="chemistry_lab", model_kind=kind, molecule=molecule, params=[] if molecular else sliders,
                title=title or ("分子的空间构型" if molecular else "合成氨的化学平衡"),
                subtitle=("拖动旋转，比较键角与分子极性。" if molecular else
                          "N₂(g) + 3H₂(g) ⇌ 2NH₃(g)　ΔH = −92.4 kJ/mol"),
                poe_prompt=poe_prompt or ("预测水和甲烷的键角大小，再用孤电子对解释差异。" if molecular else
                                          "先预测加压和加入催化剂的效果，再比较曲线终点与达平衡时间。"),
                verification=badge)
