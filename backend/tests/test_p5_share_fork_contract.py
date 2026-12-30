"""
Orrery v6 sharing, inquiry and classroom privacy contracts:
  1. Private share links default to `is_public_gallery=False` so generating a share
     link never silently leaks a user's draft into the public gallery.
  2. Forking a shared artifact with `payload_override` & `verification_override`
     faithfully preserves the student's modified parameters (e.g. catalyst 1x -> 4x)
     and verification state inside the newly created LearningSession.
  3. Gallery listing includes lightweight `preview` metadata for live specimen thumbnails
     and deduplicates multi-version duplicates by the same author/title.
  4. Only the owning teacher sees the full roster and diagnostic matrix. Students
     keep their personal records, assigned work and anonymous cohort totals.
"""
from __future__ import annotations

import json

from fastapi.testclient import TestClient
from sqlmodel import Session, select

from app.database import create_db_and_tables, engine
from app.main import app
from app.models import ExtractedConceptNode, LearningSession, LearningTurn, SharedArtifact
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
        detail = client.get(f"/api/harness/sessions/{forked_sid}", headers=_headers("student_a"))
        assert detail.status_code == 200
        lesson = detail.json()
        assert lesson["plan"]["share_source"] == {
            "slug": created_slug,
            "author_name": created["author_name"],
            "version": created["version"],
        }
        opening = next(t["content_md"] for t in lesson["turns"] if t["mode"] == "share_fork")
        assert "催化剂" in opening and "平衡转化率" in opening
        for turn in lesson["turns"]:
            assert not any(token in turn["content_md"] for token in ("/share/", "POE-T", "点击", created_slug))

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


def test_classroom_private_rows_and_anonymous_totals():
    teacher = _headers("teacher_1")
    created = client.post(
        "/api/classrooms", headers=teacher,
        json={"name": "个人诊断权限测试班", "subject": "chemistry", "province_code": "GD", "grade": "高三"},
    )
    assert created.status_code == 201
    room = created.json()
    path = f"/api/classrooms/{room['id']}"
    students = ("student_a", "student_b")
    private_title = "同学个人笔记里的键角疑问"
    node_id = forked_sid = created_slug = None
    try:
        for sid in students:
            joined = client.post(
                "/api/classrooms/join", headers=_headers(sid), json={"invite_code": room["invite_code"]},
            )
            assert joined.status_code == 200
        with Session(engine) as db:
            node = ExtractedConceptNode(
                user_id="student_b", slug=f"private-{room['id']}", subject="chemistry",
                title=private_title, mastery="learning",
            )
            db.add(node)
            db.flush()
            node_id = node.id
            db.commit()
        share = client.post(
            "/api/shares", headers=teacher,
            json={
                "subject": "chemistry", "artifact_kind": "chemistry_scene", "title": "合成氨平衡",
                "payload": build_verified_chemistry_scene("equilibrium_shift", title="合成氨平衡"),
            },
        )
        assert share.status_code == 201
        created_slug = share.json()["slug"]
        task = client.post(
            path + "/assignments", headers=teacher,
            json={"share_slug": created_slug, "title": "今日观察练习", "instructions": "对比两次平衡读数"},
        )
        assert task.status_code == 201
        fork = client.post(
            f"/api/shares/{created_slug}/fork", headers=_headers("student_b"),
            json={"title_override": private_title, "assignment_id": task.json()["id"]},
        )
        assert fork.status_code == 201
        forked_sid = fork.json()["session_id"]

        for suffix, rows_key in (("", "members"), ("/heatmap", "matrix")):
            endpoint = path + suffix
            assert client.get(endpoint, headers=_headers("student_c")).status_code == 403
            full = client.get(endpoint, headers=teacher)
            assert full.status_code == 200
            cohort = full.json()
            rows = {row["student_id"]: row for row in cohort[rows_key]}
            assert set(rows) == set(students)
            for sid, peer in (students, students[::-1]):
                response = client.get(endpoint, headers=_headers(sid))
                assert response.status_code == 200
                view = response.json()
                assert [row["student_id"] for row in view[rows_key]] == [sid]
                assert peer not in response.text
                assert rows[peer]["display_name"] not in response.text
                if sid == "student_a":
                    assert private_title not in response.text
                if suffix:
                    assert view["summary"] == cohort["summary"]
                    assert view["summary"]["student_count"] == 2
                    assert len(view["assignments"]) == len(cohort["assignments"]) == 1
                    assigned = view["assignments"][0]
                    assert assigned["id"] == task.json()["id"]
                    full_task = cohort["assignments"][0]
                    assert full_task["forked_students"] == 1 and "my_progress" not in full_task
                    assert "forked_students" not in assigned
                    assert assigned["ever_forked"] is (sid == "student_b")
                    if sid == "student_b":
                        assert assigned["my_progress"]["session_id"] == forked_sid
                    else:
                        assert assigned["my_progress"] is None and "session_id" not in response.text
                    assert [cell["concept_key"] for cell in view["matrix"][0]["cells"]] == [
                        item["key"] for item in view["concepts"]
                    ]
                else:
                    assert view["member_count"] == 2
                    assert view["class_weak_points"] == cohort["class_weak_points"]
                    assert view["members"][0] == rows[sid]
    finally:
        client.delete(path, headers=teacher)
        with Session(engine) as db:
            if node_id is not None:
                db.delete(db.get(ExtractedConceptNode, node_id))
            if forked_sid is not None:
                for turn in db.exec(select(LearningTurn).where(LearningTurn.session_id == forked_sid)).all():
                    db.delete(turn)
                db.delete(db.get(LearningSession, forked_sid))
            if created_slug:
                db.delete(db.exec(select(SharedArtifact).where(SharedArtifact.slug == created_slug)).one())
            db.commit()
