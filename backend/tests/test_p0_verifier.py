import json
import os
import sys
from pathlib import Path

import pytest

# The Windows pytest console entry point omits the backend working directory.
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.services.stem_verifier import (
    build_verified_mafs_scene,
    verify_single_variable_function as verify,
)


def test_exponential_keeps_symbolic_parameter():
    result = verify("a*exp(x) - x^2", {"a": 1})
    assert result["verified"] and result["level"] == "L2"
    assert result["derivative_expr"] == "a*exp(x) - 2*x"
    assert result["critical_points"] == []
    assert result["zeros"] == pytest.approx([-0.7034674225])
    assert result["scope_notice"]


def test_cubic():
    result = verify("x^3 - 3*x", claimed_derivative="3*(x^2 - 1)", claimed_critical_x=[-1, 1.04])
    assert result["verified"] and result["scope_notice"]
    assert result["derivative_expr"] == "3*x**2 - 3"
    points = result["critical_points"]
    assert [p["kind"] for p in points] == ["local_max", "local_min"]
    assert [p["x"] for p in points] == pytest.approx([-1, 1])
    assert [p["y"] for p in points] == pytest.approx([2, -2])
    assert result["zeros"] == pytest.approx([-(3**0.5), 0, 3**0.5])


@pytest.mark.parametrize("claim", [{"claimed_derivative": "2*x"}, {"claimed_critical_x": [2.5]},
                                   {"claimed_critical_x": [-1, 1.051]}])
def test_false_claim_rejects_badge(claim):
    result = verify("x^3 - 3*x", **claim)
    assert not result["verified"] and result["error"]
    assert result["label"] == "公式演算校验未通过"
    assert any(not check["passed"] for check in result["checks"])


@pytest.mark.parametrize("payload", [
    "__import__('os').system('echo hi')", "lambda x: x", "x.eval()", "x[0]",
    "unknown(x)", "x;exec(x)", "x" * 241, "x.__class__", "2^2^100",
    "(2^999)^999", "2^(999*999*999)",
])
def test_rejects_unsafe_input(payload, monkeypatch):
    monkeypatch.setattr(os, "system", lambda *_: pytest.fail("executed user input"))
    assert not verify(payload)["verified"]
    assert not verify("x", claimed_derivative=payload)["verified"]


@pytest.mark.parametrize(("expr", "zeros"), [
    ("ln(x)", [1]), ("1/(x-0.1)", []), ("tan(x)", [0]), ("(x-0.3)^2", [0.3]),
    ("2x - 1", [0.5]), ("abs(x)", [0]),
])
def test_numerical_domain(expr, zeros):
    result = verify(expr, domain=(-2, 2))
    assert result["verified"]
    assert result["zeros"] == pytest.approx(zeros)
    json.dumps(result, allow_nan=False)


def test_stationary_inflection():
    assert verify("x^3")["critical_points"] == [dict(x=0, y=0, kind="inflection")]


@pytest.mark.parametrize("expr", ["a*x", "ln(x-10)"])
def test_numerical_failure(expr):
    result = verify(expr)
    assert result["level"] == "L1" and not result["verified"]


@pytest.mark.parametrize(("topic", "expr"), [
    ("含参函数 f(x)=a*e^x - x^2 的单调性与极值", "a*exp(x) - x^2"),
    ("三次函数", "x^3 - 3*a*x"), ("对数函数", "ln(x) - a*x + 1"),
    ("正弦函数", "a*sin(b*x) + c"),
])
def test_scene(topic, expr):
    scene = build_verified_mafs_scene(topic)
    assert scene["kind"] == "mafs_function_lab"
    assert scene["functions"][0]["expr"] == expr
    assert scene["verification"]["verified"]
    assert scene["params"][0]["value"] == 1
    assert scene["expression_latex"] and scene["poe_prompt"]
    json.dumps(scene, allow_nan=False)
