import math
from itertools import product

import numpy as np
import pytest

from app.services.chemistry_verifier import build_verified_chemistry_scene as build
from app.services.chemistry_verifier import verify_chemistry_scene as verify


def equilibrium(**params):
    result = verify("equilibrium_shift", params)
    assert result["verified"] and result["level"] == "L3", result
    m = result["metrics"]
    assert m["mass_action_residual"] < 1e-6
    assert m["atom_residual"] < 1e-9
    n, h, a = (m[k] for k in ("eq_n2", "eq_h2", "eq_nh3"))
    assert min(n, h, a) > 0
    assert n+a/2 == pytest.approx(params.get("n_n2", 1))
    assert h+1.5*a == pytest.approx(params.get("n_h2", 3))
    scale = params.get("pressure_atm", 5)/(n+h+a)
    assert a*a/(n*h**3*scale**2) == pytest.approx(m["kp"], rel=1e-6)
    return m


def test_response():
    m = equilibrium()
    assert m["kp"] == pytest.approx(.08)
    mid = m["conversion_pct"]
    assert equilibrium(pressure_atm=1)["conversion_pct"] < mid < equilibrium(pressure_atm=20)["conversion_pct"]
    assert equilibrium(temp_k=850)["conversion_pct"] < mid < equilibrium(temp_k=500)["conversion_pct"]
    assert abs(equilibrium(catalyst=4)["conversion_pct"]-mid) < 1e-9
    assert verify("equilibrium_shift", claimed_conversion=mid/100+.02)["verified"]
    assert not verify("equilibrium_shift", claimed_conversion=mid/100+.021)["verified"]


@pytest.mark.parametrize("t,p,n,h", list(product((450, 900), (1, 20), (.2, 4), (.5, 8))))
def test_limits(t, p, n, h):
    equilibrium(temp_k=t, pressure_atm=p, n_n2=n, n_h2=h, catalyst=3.7)


@pytest.mark.parametrize("topic,key,indices,target", [
    ("甲烷", "CH4", (1, 0, 2), 109.5), ("水", "H2O", (1, 0, 2), 104.5),
    ("氨分子", "NH3", (1, 0, 2), 107.3), ("二氧化碳", "CO2", (0, 1, 2), 180),
    ("乙烯", "C2H4", (2, 0, 1), 120), ("苯", "C6H6", (5, 0, 1), 120),
    ("酒精", "C2H5OH", (0, 1, 2), 109.5), ("乙醇", "C2H5OH", (1, 2, 8), 104.5),
])
def test_geometry(topic, key, indices, target):
    scene = build(topic)
    assert scene["model_kind"] == "molecule_3d" and scene["verification"]["verified"]
    mol = scene["molecule"]
    assert mol["id"] == key and len(mol["catalog"]) == 7
    assert build(key)["molecule"]["id"] == key
    xyz = np.array([[a[k] for k in "xyz"] for a in mol["atoms"]])
    a, b, c = xyz[list(indices)]
    u, v = a-b, c-b
    measured = math.degrees(math.acos(np.clip(u@v/(np.linalg.norm(u)*np.linalg.norm(v)), -1, 1)))
    assert abs(measured-target) < .1
    for bond in mol["bonds"]:
        assert .9 < np.linalg.norm(xyz[bond["a"]]-xyz[bond["b"]]) < 1.6
    badge = verify("molecule_3d", molecule_id=key, claimed_angle_deg=target)
    assert badge["verified"] and badge["level"] == "L3"
    assert abs(badge["metrics"]["bond_angle_deg"]-mol["bond_angle_deg"]) < .1


@pytest.mark.parametrize("field,value", [
    ("temp_k", 0), ("pressure_atm", -1), ("n_n2", -1), ("n_h2", 0),
    ("catalyst", 0), ("temp_k", math.nan), ("pressure_atm", math.inf),
])
def test_invalid(field, value):
    badge = verify("equilibrium_shift", {field: value})
    assert not badge["verified"] and badge["error"]


def test_routing_and_rejection():
    for topic in ("合成氨", "勒夏特列原理", "NH₃ 转化率", "催化剂与速率"):
        scene = build(topic)
        assert scene["model_kind"] == "equilibrium_shift" and scene["verification"]["verified"]
    assert build("H₂O 键角")["molecule"]["id"] == "H2O"
    assert not verify("molecule_3d", molecule_id="H2O", claimed_angle_deg=180)["verified"]
    assert not verify("molecule_3d", molecule_id="XYZ")["verified"]
    assert not verify("unknown")["verified"]
