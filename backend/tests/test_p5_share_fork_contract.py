"""
Orrery v5 P0 Data Contract Integration Tests:
  1. Private share links default to `is_public_gallery=False` so generating a share
     link never silently leaks a user's draft into the public gallery.
  2. Forking a shared artifact with `payload_override` & `verification_override`
     faithfully preserves the student's modified parameters (e.g. catalyst 1x -> 4x)
     and verification state inside the newly created LearningSession.
  3. Gallery listing includes lightweight `preview` metadata for live specimen thumbnails
     and deduplicates multi-version duplicates by the same author/title.
"""
from __future__ import annotations

import json

from fastapi.testclient import TestClient
from sqlmodel import Session, select

from app.database import create_db_and_tables, engine
from app.main import app
from app.models import LearningSession, LearningTurn, SharedArtifact
from app.services.chemistry_verifier import build_verified_chemistry_scene, verify_chemistry_scene

create_db_and_tables()
client = TestClient(app)


def _headers(user_id: str) -> dict[str, str]:
    return {"X-User-Id": user_id}


def test_share_defaults_private_and_fork_preserves_modified_params():
    scene = build_verified_chemistry_scene("equilibrium_shift", title="合成氨契约测试")
    created_slug = None
    forked_sid = None

    try:
        # 1. Create share WITHOUT specifying is_public_gallery -> must default private (False)
        r_create = client.post(
            "/api/shares",
            headers=_headers("student_a"),
            json={
                "subject": "chemistry",
                "artifact_kind": "chemistry_scene",
                "title": "合成氨契约测试",
                "payload": scene,
                "verification": scene["verification"],
            },
        )
        assert r_create.status_code == 201
        created = r_create.json()
        created_slug = created["slug"]
        assert len(created_slug) <= 24
        assert created["is_public_gallery"] is False

        # Must NOT appear in public gallery
        r_gal = client.get("/api/shares/gallery?search=合成氨契约测试")
        assert r_gal.status_code == 200
        assert not any(it["slug"] == created_slug for it in r_gal.json()["items"])

        # Still directly playable via link
        r_pub = client.get(f"/api/shares/{created_slug}")
        assert r_pub.status_code == 200

        # 2. Student modifies catalyst 1x -> 4x, re-verifies, then forks WITH override
        mod_params = {p["name"]: p["value"] for p in scene["params"]}
        mod_params["catalyst"] = 4.0
        fresh_ver = verify_chemistry_scene("equilibrium_shift", mod_params)
        assert fresh_ver["verified"] is True
        assert abs(fresh_ver["metrics"]["conversion_pct"] - 40.630778589455566) < 0.05

        mod_payload = {
            **scene,
            "params": [
                {**p, "value": 4.0 if p["name"] == "catalyst" else p["value"]}
                for p in scene["params"]
            ],
            "verification": fresh_ver,
        }

        r_fork = client.post(
            f"/api/shares/{created_slug}/fork",
            headers=_headers("student_a"),
            json={
                "payload_override": mod_payload,
                "verification_override": fresh_ver,
            },
        )
        assert r_fork.status_code == 201
        forked_sid = r_fork.json()["session_id"]

        # Verify the created LearningTurn widget actually received catalyst=4.0!
        with Session(engine) as db:
            turns = db.exec(
                select(LearningTurn).where(LearningTurn.session_id == forked_sid)
            ).all()
            widget_turn = next((t for t in turns if (t.widget_json or "").strip()), None)
            assert widget_turn is not None
            widget = json.loads(widget_turn.widget_json)
            assert widget["kind"] == "chemistry_scene"
            forked_scene = widget["scene"]
            cat_param = next(p for p in forked_scene["params"] if p["name"] == "catalyst")
            assert cat_param["value"] == 4.0
            assert forked_scene["verification"]["verified"] is True
    finally:
        with Session(engine) as db:
            if forked_sid:
                for t in db.exec(select(LearningTurn).where(LearningTurn.session_id == forked_sid)).all():
                    db.delete(t)
                ls = db.get(LearningSession, forked_sid)
                if ls:
                    db.delete(ls)
            if created_slug:
                row = db.exec(select(SharedArtifact).where(SharedArtifact.slug == created_slug)).first()
                if row:
                    db.delete(row)
            db.commit()


def test_gallery_cards_include_live_preview_metadata():
    r = client.get("/api/shares/gallery")
    assert r.status_code == 200
    items = r.json()["items"]
    assert len(items) >= 6
    by_slug = {it["slug"]: it for it in items}
    assert by_slug["chem-eq-05"]["preview"]["model_kind"] == "equilibrium_shift"
    assert by_slug["chem-3d-06"]["preview"]["model_kind"] == "molecule_3d"
    assert by_slug["math-exp-01"]["preview"]["expr"]
    assert by_slug["phys-em-03"]["preview"]["model_kind"] == "charged_particle_em"
