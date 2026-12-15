import json
import math

import pytest

from app.services.physics_verifier import build_verified_physics_scene, verify_physics_scene

EM = "charged_particle_em"
SLOPE = "incline_block_energy"


@pytest.mark.parametrize("v,split,e,b,q", [(4, 3, 2, 1.2, 1.5), (7, 2, -6, 4, 5), (3, 1, 0, .2, .2)])
def test_fields(v, split, e, b, q):
    badge = verify_physics_scene(EM, dict(v0=v, x_split=split, E=e, B=b, q_over_m=q))
    json.dumps(badge, allow_nan=False)
    assert badge["verified"] and badge["level"] == "L3"
    assert "不含复杂题干建模" in badge["scope_notice"]
    assert {"洛伦兹力速率守恒", "电场动能定理", "回旋半径"} <= {
        c["name"] for c in badge["checks"] if c["passed"]}
    metrics = badge["metrics"]
    speed = math.hypot(v, q*e*split/v)
    assert metrics["exit_speed_ms"] == pytest.approx(speed)
    assert metrics["radius_m"] == pytest.approx(speed/(q*b))
    assert metrics["conservation_residual"] < .001
    assert metrics["flight_time_s"] == 3


def test_incline():
    badge = verify_physics_scene(SLOPE)
    assert badge["verified"]
    metrics = badge["metrics"]
    a = 9.8*(.5 - .2*math.cos(math.pi/6))
    assert metrics["accel_ms2"] == pytest.approx(a)
    assert metrics["max_speed_ms"] == pytest.approx(math.sqrt(1.5**2 + 12*a))
    assert metrics["heat_j"] == pytest.approx(2*9.8*.2*math.cos(math.pi/6)*6)
    assert metrics["conservation_residual"] < .001


@pytest.mark.parametrize("v", [0., 2.])
def test_early_stop(v):
    badge = verify_physics_scene(SLOPE, dict(mu=.9, theta_deg=20, v0=v))
    assert badge["verified"]
    metrics = badge["metrics"]
    theta = math.radians(20)
    decel = 9.8*(.9*math.cos(theta) - math.sin(theta))
    assert metrics["flight_time_s"] == pytest.approx(v/decel)
    assert metrics["heat_j"] == pytest.approx(.9*2*9.8*math.cos(theta)*v*v/(2*decel))
    assert metrics["conservation_residual"] < .001


@pytest.mark.parametrize("kind,claim", [(EM, dict(claimed_radius=9)), (SLOPE, dict(claimed_accel=-1)),
                                        (EM, dict(claimed_radius=float("nan")))])
def test_wrong_claim(kind, claim):
    result = verify_physics_scene(kind, **claim)
    assert not result["verified"] and "声明" in result["error"]
    assert result["label"] == "物理约束校验未通过"


def test_claim_thresholds():
    assert verify_physics_scene(EM, dict(E=0, B=1, q_over_m=1), claimed_radius=4.05)["verified"]
    assert not verify_physics_scene(EM, dict(E=0, B=1, q_over_m=1), claimed_radius=4.06)["verified"]
    assert not verify_physics_scene(EM, dict(E=0, B=4, q_over_m=1), claimed_radius=1.03)["verified"]


@pytest.mark.parametrize("kind,params", [
    (EM, dict(B=0)), (EM, dict(v0=0)), (EM, dict(q_over_m=-1)), (EM, dict(x_split=0)),
    (EM, dict(E=float("inf"))), (SLOPE, dict(m=-1)), (SLOPE, dict(mu=-.2)),
    (SLOPE, dict(theta_deg=95)), (SLOPE, dict(L=0)), (SLOPE, dict(m=float("nan"))),
    (EM, dict(v0=1, x_split=6)), ("other", {}),
])
def test_rejection(kind, params):
    badge = verify_physics_scene(kind, params)
    assert not badge["verified"] and badge["error"]
    json.dumps(badge, allow_nan=False)


@pytest.mark.parametrize("topic,kind", [("复合场中的粒子偏转", EM), ("洛伦兹力与回旋", EM),
                                         ("斜面上木块的机械能", SLOPE), ("冲量和动量", SLOPE)])
def test_scene(topic, kind):
    scene = build_verified_physics_scene(topic, params={"v0": 5})
    assert scene["model_kind"] == kind and scene["kind"] == "rk4_physics_lab"
    assert scene["verification"]["verified"]
    assert {p["name"]: p["value"] for p in scene["params"]}["v0"] == 5
    json.dumps(scene, allow_nan=False)
