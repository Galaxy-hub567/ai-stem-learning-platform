"""Symbolic differentiation and finite-interval numerical checks for the math lab."""

import ast
import math
import re
from string import ascii_lowercase

import numpy as np
import sympy as sp
from sympy.parsing.sympy_parser import (
    convert_xor, implicit_multiplication_application, parse_expr,
    standard_transformations, stringify_expr,
)

_SYMBOLS = {c: sp.Symbol(c, real=True) for c in ascii_lowercase if c != "e"}
_X = _SYMBOLS["x"]
_FUNCTIONS = dict(sin=sp.sin, cos=sp.cos, tan=sp.tan, exp=sp.exp,
                  log=sp.log, ln=sp.log, sqrt=sp.sqrt, Abs=sp.Abs, abs=sp.Abs)
_NAMES = {**_SYMBOLS, **_FUNCTIONS, "pi": sp.pi, "E": sp.E, "e": sp.E}
_GLOBALS = {"__builtins__": {}, "Integer": sp.Integer, "Float": sp.Float}
_TRANSFORMS = standard_transformations + (implicit_multiplication_application, convert_xor)
_SCOPE = "仅校验公式求导与指定区间数值极值/零点，不含题意建模正确性"


def _parse(source: str) -> sp.Expr:
    if (not isinstance(source, str) or len(source) > 240
            or re.search(r"__|import|exec|eval|lambda|[;\[\]{}]", source, re.I)
            or not re.fullmatch(r"[a-zA-Z0-9.+*/^() \t-]+", source)
            or "//" in source or re.search(r"\.(?!\d)|\d[eE]\d", source)):
        raise ValueError("公式包含不允许的字符或长度超限")
    source = source.strip()
    for name in re.findall("[A-Za-z]+", source):
        if name not in _NAMES:
            raise ValueError(f"未知变量或函数 {name}")
    # Validate the transformed grammar before parse_expr evaluates anything.
    code = stringify_expr(source, _NAMES.copy(), _GLOBALS, _TRANSFORMS)
    tree = ast.parse(code, mode="eval")
    for node in ast.walk(tree):
        if isinstance(node, ast.Call):
            if (not isinstance(node.func, ast.Name)
                    or node.func.id not in {*_FUNCTIONS, "Integer", "Float"}
                    or len(node.args) != 1 or node.keywords):
                raise ValueError("不支持的函数调用")
        elif isinstance(node, ast.Name):
            if node.id not in _NAMES and node.id not in ("Integer", "Float"):
                raise ValueError("未知符号")
        elif not isinstance(node, (ast.Expression, ast.BinOp, ast.UnaryOp, ast.Load,
                                   ast.Constant, ast.Add, ast.Sub, ast.Mult, ast.Div,
                                   ast.Pow, ast.UAdd, ast.USub)):
            raise ValueError("不支持的运算")
        if isinstance(node, ast.BinOp) and isinstance(node.op, ast.Pow):
            base = list(ast.walk(node.left))
            if (any(isinstance(n, ast.Pow) for n in base)
                    and not any(isinstance(n, ast.Name) and n.id in _SYMBOLS for n in base)):
                raise ValueError("不支持嵌套幂")
            if any(isinstance(n, ast.Pow) or
                   (isinstance(n, ast.BinOp) and isinstance(n.op, ast.Mult)
                    and not any(isinstance(t, ast.Name) and t.id in _SYMBOLS
                                for t in ast.walk(n))) or
                   (isinstance(n, ast.Constant) and abs(float(n.value)) > 1000)
                   for n in ast.walk(node.right)):
                raise ValueError("指数过大或嵌套")
    expr = parse_expr(source, local_dict=_NAMES.copy(), global_dict=_GLOBALS,
                      transformations=_TRANSFORMS)
    if not isinstance(expr, sp.Expr) or expr.has(sp.zoo, sp.nan, sp.oo, sp.I):
        raise ValueError("请输入实数函数")
    return expr


def _numeric(expr, values):
    bound = expr.subs(values)
    if bound.free_symbols - {_X}:
        raise ValueError("请提供所有参数的数值")
    fn = sp.lambdify(_X, bound, modules="numpy")

    def evaluate(x):
        try:
            y = np.asarray(fn(np.asarray(x, dtype=float)), dtype=float)
            return np.broadcast_to(y, np.shape(x)) if np.ndim(x) else float(y)
        except (ArithmeticError, TypeError, ValueError):
            return np.full(np.shape(x), np.nan) if np.ndim(x) else math.nan

    return evaluate


def _roots(fn, grid, extra=()):
    ys = fn(grid)
    finite = np.isfinite(ys)
    if not np.any(finite & (ys != 0)):
        return []  # A flat zero interval has no isolated roots.
    roots = grid[finite & (ys == 0)].tolist()
    roots.extend(x for x in extra if abs(fn(x)) < 1e-10)
    changes = finite[1:] & finite[:-1] & (np.signbit(ys[1:]) != np.signbit(ys[:-1]))
    for i in np.flatnonzero(changes):
        lo, hi = float(grid[i]), float(grid[i + 1])
        for _ in range(55):
            mid = (lo + hi) / 2
            y = fn(mid)
            if not math.isfinite(y) or y == 0:
                break
            if (y < 0) == (ys[i] < 0):
                lo = mid
            else:
                hi = mid
        # A sign change across a pole does not imply a zero.
        if abs(y) < 1e-7:
            roots.append(mid)
    unique = []
    for root in sorted(roots):
        if not unique or root - unique[-1] > 1e-7:
            unique.append(float(root))
    return unique


def verify_single_variable_function(
    expr_str: str, param_values: dict[str, float] | None = None,
    claimed_derivative: str | None = None, claimed_critical_x: list[float] | None = None,
    domain: tuple[float, float] = (-6.0, 6.0),
) -> dict:
    checks = []
    result = dict(level="L1", scope_notice=_SCOPE, expression_latex="", derivative_expr="",
                  derivative_latex="", critical_points=[], zeros=[], checks=checks)

    def check(name, passed, detail):
        checks.append(dict(name=name, passed=bool(passed), detail=detail))

    stage = "symbolic"
    try:
        expr = _parse(expr_str)
        first = sp.diff(expr, _X)
        second = sp.diff(first, _X)
        result.update(expression_latex=sp.latex(expr), derivative_expr=str(first),
                      derivative_latex=sp.latex(first))
        check(stage, True, f"f'(x) = {first}")
        if claimed_derivative is not None:
            stage = "claimed_derivative"
            equal = sp.simplify(first - _parse(claimed_derivative)) == 0
            check(stage, equal, "导函数一致" if equal else f"导函数不一致，应为 {first}")

        stage = "numeric"
        left, right = map(float, domain)
        if not (math.isfinite(right - left) and left < right):
            raise ValueError("区间无效")
        values = {}
        for key, value in (param_values or {}).items():
            if key not in _SYMBOLS or key == "x" or not math.isfinite(float(value)):
                raise ValueError("参数无效")
            values[_SYMBOLS[key]] = float(value)
        f, df = _numeric(expr, values), _numeric(first, values)
        grid = np.linspace(left, right, 800)
        with np.errstate(all="ignore"):
            if not np.any(np.isfinite(f(grid)) & np.isfinite(df(grid))):
                raise ValueError("区间内无有效数值")
            corners = first.has(sp.sign)
            turning = [] if corners else _roots(_numeric(second, values), grid)
            stationary = _roots(df, grid, turning)
            if corners:
                for sign in first.atoms(sp.sign):
                    stationary.extend(_roots(_numeric(sign.args[0], values), grid))
                stationary = sorted(set(stationary))
            points = []
            h = (right - left) * 1e-5
            for x in stationary:
                y = f(x)
                if not math.isfinite(y):
                    continue
                before, after = df(x - h), df(x + h)
                if before < 0 < after:
                    kind = "local_min"
                elif before > 0 > after:
                    kind = "local_max"
                else:
                    kind = "inflection"
                points.append(dict(x=x, y=y, kind=kind))
            result.update(level="L2", critical_points=points, zeros=_roots(f, grid, stationary))
        check(stage, True, "已采样 800 个点并检查零点与驻点")
        if claimed_critical_x is not None:
            stage = "claimed_critical_x"
            valid = all(any(abs(float(x) - p["x"]) <= 0.05 for p in points)
                        for x in claimed_critical_x)
            check(stage, valid, "驻点一致" if valid else "所给驻点与计算结果不一致")
    except Exception as exc:
        check(stage, False, str(exc) or "公式无法解析或计算")
    errors = [c["detail"] for c in checks if not c["passed"]]
    return dict(**result, verified=not errors, error="；".join(errors) or None,
                label="公式演算校验未通过" if errors else "符号与数值演算已校验")


def build_verified_mafs_scene(
    topic: str, expr: str | None = None, params: list[dict] | None = None,
    title: str | None = None, domain: tuple[float, float] = (-4.0, 4.0),
    poe_prompt: str | None = None,
) -> dict:
    if expr is None:
        if re.search(r"三次|x\^3|x³|x\*\*3", topic, re.I):
            expr = "x^3 - 3*a*x"
        elif re.search(r"对数|ln|log", topic, re.I):
            expr = "ln(x) - a*x + 1"
        elif re.search(r"三角|正弦|sin|周期", topic, re.I):
            expr = "a*sin(b*x) + c"
        else:
            expr = "a*exp(x) - x^2"
    if params is None:
        letters = set(re.findall(r"[A-Za-z]+", expr)).intersection(_SYMBOLS) - {"x"}
        params = [dict(name=k, value=0 if k == "c" else 1, min=-3, max=3, step=0.05)
                  for k in sorted(letters)]
    values = {p["name"]: p["value"] for p in params}
    verification = verify_single_variable_function(expr, values, domain=domain)
    return dict(
        kind="mafs_function_lab", title=title or topic,
        subtitle="沿曲线拖动 P，观察切线斜率与函数增减的关系。",
        expression_latex=verification["expression_latex"], domain=list(domain),
        range=[-5, 5], params=params, functions=[dict(expr=expr, label="f(x)")],
        initial_x=min(domain[1], max(domain[0], 0.75)),
        poe_prompt=poe_prompt or ("改变参数前，先预测驻点会怎样移动。" if params
                                  else "先预测切线在哪些位置水平，再拖动 P 验证。"),
        verification=verification,
    )
