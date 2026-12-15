"""
Orrery v4 P1 Integration Tests:
  1. Shareable Artifact lifecycle: POST /api/shares -> PUBLIC GET /api/shares/{slug} (zero auth!)
     -> PUBLIC stateless verify-math & verify-physics -> authenticated POST /api/shares/{slug}/fork
     into a brand-new pre-seeded LearningSession.
  2. Full 15-Case Gaokao STEM Regression Benchmark (`evals.gaokao_15_eval`).
"""
from __future__ import annotations

from fastapi.testclient import TestClient
from sqlmodel import Session, select

from app.database import create_db_and_tables, engine
from app.main import app
from app.models import SharedArtifact, User
from app.services.physics_verifier import build_verified_physics_scene
from app.services.stem_verifier import build_verified_mafs_scene
from evals.gaokao_15_eval import run_gaokao_15_eval


create_db_and_tables()
client = TestClient(app)


def _demo_headers() -> dict[str, str]:
    with Session(engine) as db:
        u = db.exec(select(User).where(User.role == "student")).first() or db.exec(select(User)).first()
        assert u is not None
        return {"X-User-Id": u.id}


def test_public_share_and_fork_growth_loop():
    headers = _demo_headers()
    phys_scene = build_verified_physics_scene("带电粒子垂直进入匀强电场与磁场组合场偏转")
    assert phys_scene["verification"]["verified"] is True

    # 1. Create shareable artifact card (authenticated)
    r_create = client.post(
        "/api/shares",
        headers=headers,
        json={
            "subject": "physics",
            "artifact_kind": "physics_scene",
            "title": phys_scene["title"],
            "payload": phys_scene,
            "verification": phys_scene["verification"],
        },
    )
    assert r_create.status_code == 201
    created = r_create.json()
    slug = created["slug"]
    assert created["share_url"] == f"/share/{slug}"
    assert created["version"] >= 1

    forked_sid = None
    try:
        # 2. PUBLIC GET without ANY auth headers — must work for anonymous class students!
        r_pub = client.get(f"/api/shares/{slug}")
        assert r_pub.status_code == 200
        pub = r_pub.json()
        assert pub["slug"] == slug
        assert pub["view_count"] >= 1
        assert pub["payload"]["kind"] == "rk4_physics_lab"

        # 3. PUBLIC stateless re-verification endpoints (no auth needed!)
        r_vm = client.post("/api/shares/public/verify-math", json={"expr": "x^3 - 3*x", "domain": [-4, 4]})
        assert r_vm.status_code == 200 and r_vm.json()["verified"] is True

        r_vp = client.post(
            "/api/shares/public/verify-physics",
            json={"model_kind": "charged_particle_em", "params": {"v0": 5.0, "q_over_m": 1.5, "E": 2.0, "B": 1.2, "x_split": 3.0}},
        )
        assert r_vp.status_code == 200 and r_vp.json()["verified"] is True

        # 4. Fork shared card into a brand-new Orrery LearningSession
        r_fork = client.post(f"/api/shares/{slug}/fork", headers=headers)
        assert r_fork.status_code == 201
        fork_data = r_fork.json()
        forked_sid = fork_data["session_id"]
        assert fork_data["fork_count"] >= 1

        # Verify forked session contains the playable physics_scene turn!
        r_sess = client.get(f"/api/harness/sessions/{forked_sid}", headers=headers)
        assert r_sess.status_code == 200
        turns = r_sess.json()["turns"]
        assert any((t.get("widget") or {}).get("kind") == "physics_scene" for t in turns)

        # Also test sharing a math Mafs scene
        math_scene = build_verified_mafs_scene("含参导数 f(x)=a*e^x - x^2")
        r_m = client.post(
            "/api/shares",
            headers=headers,
            json={
                "subject": "math",
                "artifact_kind": "stem_scene",
                "title": math_scene["title"],
                "payload": math_scene,
            },
        )
        assert r_m.status_code == 201
        math_slug = r_m.json()["slug"]
        assert client.get(f"/api/shares/{math_slug}").status_code == 200

        with Session(engine) as db:
            for s in (slug, math_slug):
                row = db.exec(select(SharedArtifact).where(SharedArtifact.slug == s)).first()
                if row:
                    db.delete(row)
            db.commit()
    finally:
        if forked_sid:
            client.delete(f"/api/harness/sessions/{forked_sid}", headers=headers)


def test_gaokao_15_case_regression_benchmark():
    # Regression guard: EM topic mentioning "做功" ("洛伦兹力不做功") MUST still route to charged_particle_em
    em_work_scene = build_verified_physics_scene("带电粒子在电场中偏转，分析电场力做功与洛伦兹力不做功的组合场问题")
    assert em_work_scene["model_kind"] == "charged_particle_em"

    report = run_gaokao_15_eval()
    failed = [r for r in report["results"] if not r["passed"]]
    assert report["total"] == 15
    assert report["passed"] == 15, f"Failed benchmark cases: {failed}"
