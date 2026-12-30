"""
Orrery v4 P3 Integration Tests:
  1. Curated Public Gallery (`GET /api/shares/gallery`): auto-seeds 6 verified flagship
     Math/Physics/Chemistry cards, supports subject/search/teacher_verified filters & sorting.
  2. Teacher Endorsement (`POST /api/shares/{slug}/endorse`): strict teacher RBAC (403 for students),
     stamps `teacher_verified=True` and `endorsed_by`.
  3. Classroom Multi-Tenant Misconception Heatmap (`GET /api/classrooms/{id}/heatmap`):
     - Strict multi-tenant RBAC (403 for unjoined students & other teachers).
     - Aggregates WrongQuestion + ExtractedConceptNode + LearningEvidence into ranked concepts
       and a Student x Concept matrix with states 0..3.
  4. Classroom Interactive Artifact Assignments (`POST/DELETE /api/classrooms/{id}/assignments`):
     - Teacher-only creation/deletion (403 for students).
     - Tracks enrolled students' explicit task opens separately from public forks.
"""
from __future__ import annotations

from fastapi.testclient import TestClient
from sqlmodel import Session, select

from app.database import create_db_and_tables, engine
from app.models import (
    ClassroomAssignment,
    ExtractedConceptNode,
    LearningEvidence,
    LearningSession,
    LearningTurn,
    Question,
    SharedArtifact,
    User,
    WrongQuestion,
)
from app.main import app
from app.services.stem_verifier import build_verified_mafs_scene


create_db_and_tables()
client = TestClient(app)


def _headers(user_id: str) -> dict[str, str]:
    return {"X-User-Id": user_id}


def test_gallery_auto_seeds_six_verified_flagship_cards_and_filters():
    # Public call — ZERO authentication required!
    r = client.get("/api/shares/gallery")
    assert r.status_code == 200
    data = r.json()
    items = data["items"]
    slugs = {it["slug"] for it in items}
    expected_flagships = {
        "math-exp-01",
        "math-log-02",
        "phys-em-03",
        "phys-sl-04",
        "chem-eq-05",
        "chem-3d-06",
    }
    assert expected_flagships.issubset(slugs)
    assert data["stats"]["teacher_verified"] >= 6

    # Every seeded flagship card must carry a verified L1-L3 verification object
    for it in items:
        if it["slug"] in expected_flagships:
            assert it["teacher_verified"] is True
            assert it["verification"] and it["verification"].get("verified") is True

    # Subject filter: physics
    r_phys = client.get("/api/shares/gallery?subject=physics")
    assert r_phys.status_code == 200
    phys_items = r_phys.json()["items"]
    assert len(phys_items) >= 2
    assert all(it["subject"] == "physics" for it in phys_items)

    # Search filter: 合成氨
    r_search = client.get("/api/shares/gallery?search=合成氨")
    assert r_search.status_code == 200
    assert any(it["slug"] == "chem-eq-05" for it in r_search.json()["items"])

    # Verified-only filter
    r_ver = client.get("/api/shares/gallery?teacher_verified_only=true&sort=popular")
    assert r_ver.status_code == 200
    assert all(it["teacher_verified"] is True for it in r_ver.json()["items"])


def test_teacher_endorse_rbac_and_persistence():
    scene = build_verified_mafs_scene("f(x) = x^3 - 3*x", title="P3 教研盖章测试曲线")
    r_create = client.post(
        "/api/shares",
        headers=_headers("student_a"),
        json={
            "subject": "math",
            "artifact_kind": "stem_scene",
            "title": "P3 教研盖章测试曲线",
            "payload": scene,
            "verification": scene["verification"],
            "is_public_gallery": True,
            "tags": ["导数", "极值"],
        },
    )
    assert r_create.status_code == 201
    created = r_create.json()
    slug = created["slug"]
    assert created["teacher_verified"] is False

    try:
        # Student cannot endorse!
        r_forbid = client.post(f"/api/shares/{slug}/endorse", headers=_headers("student_a"))
        assert r_forbid.status_code == 403

        # Teacher endorses cleanly
        r_ok = client.post(f"/api/shares/{slug}/endorse", headers=_headers("teacher_1"))
        assert r_ok.status_code == 200
        endorsed = r_ok.json()
        assert endorsed["teacher_verified"] is True
        assert endorsed["endorsed_by"]

        # Appears in teacher_verified_only gallery query
        r_gal = client.get("/api/shares/gallery?teacher_verified_only=true&search=P3")
        assert r_gal.status_code == 200
        assert any(it["slug"] == slug for it in r_gal.json()["items"])
    finally:
        with Session(engine) as db:
            row = db.exec(select(SharedArtifact).where(SharedArtifact.slug == slug)).first()
            if row:
                db.delete(row)
                db.commit()


def test_classroom_heatmap_rbac_matrix_and_interactive_assignment_fork_tracking():
    # Ensure flagship shares exist first
    assert client.get("/api/shares/gallery").status_code == 200

    # 1. Teacher creates a fresh isolated classroom
    r_cls = client.post(
        "/api/classrooms",
        headers=_headers("teacher_1"),
        json={
            "name": "P3 热力图测试实验班",
            "subject": "physics",
            "grade": "高三",
            "province_code": "GD",
            "description": "自动化测试班级",
        },
    )
    assert r_cls.status_code == 201
    cls = r_cls.json()
    cid = cls["id"]
    invite_code = cls["invite_code"]

    created_node_id = None
    created_session_id = None
    created_wrong_id = None
    forked_session_id = None
    other_teacher_id = "teacher_p3_other"

    try:
        # 2. Student A joins; Student B does NOT join
        r_join = client.post(
            "/api/classrooms/join",
            headers=_headers("student_a"),
            json={"invite_code": invite_code},
        )
        assert r_join.status_code == 200

        # Multi-tenant RBAC: Student B (not a member) gets 403
        r_b = client.get(f"/api/classrooms/{cid}/heatmap", headers=_headers("student_b"))
        assert r_b.status_code == 403

        # Multi-tenant RBAC: another teacher gets 403
        with Session(engine) as db:
            if not db.get(User, other_teacher_id):
                db.add(
                    User(
                        id=other_teacher_id,
                        username=other_teacher_id,
                        display_name="李老师",
                        role="teacher",
                        province_code="ALL",
                    )
                )
                db.commit()
        r_other_t = client.get(f"/api/classrooms/{cid}/heatmap", headers=_headers(other_teacher_id))
        assert r_other_t.status_code == 403

        # 3. Seed real learning signals for Student A:
        #    (a) mastered concept node
        #    (b) verified transfer evidence
        with Session(engine) as db:
            gn = ExtractedConceptNode(
                user_id="student_a",
                slug="p3-em-radius-test",
                subject="physics",
                title="P3电磁偏转临界半径",
                statement="qvB=mv^2/R",
                mastery="mastered",
            )
            db.add(gn)
            db.flush()
            created_node_id = gn.id

            ls = LearningSession(
                user_id="student_a",
                title="P3电磁偏转临界半径",
                subject="physics",
                mode="teach",
                phase="completed",
            )
            db.add(ls)
            db.flush()
            created_session_id = ls.id

            db.add(
                LearningEvidence(
                    session_id=ls.id,
                    user_id="student_a",
                    node_id="n1",
                    stage="transfer",
                    summary="独立通过洛伦兹力半径变式题",
                    is_verified=True,
                )
            )

            # Also ensure at least one unmastered WrongQuestion for Student A if none exists
            q = db.exec(select(Question)).first()
            if q is not None:
                wq = WrongQuestion(
                    student_id="student_a",
                    question_id=q.id,
                    mastered=False,
                )
                db.add(wq)
                db.flush()
                created_wrong_id = wq.id
            db.commit()

        # 4. Teacher and enrolled Student A both read heatmap cleanly
        r_hm_t = client.get(f"/api/classrooms/{cid}/heatmap", headers=_headers("teacher_1"))
        assert r_hm_t.status_code == 200
        hm = r_hm_t.json()
        assert hm["summary"]["student_count"] == 1
        assert hm["summary"]["concept_count"] >= 1
        assert len(hm["matrix"]) == 1
        assert hm["matrix"][0]["student_id"] == "student_a"

        # Mastered concept should appear with state == 3
        concept_states = {c["concept_key"]: c["state"] for c in hm["matrix"][0]["cells"]}
        if "P3电磁偏转临界半径" in concept_states:
            assert concept_states["P3电磁偏转临界半径"] == 3

        r_hm_s = client.get(f"/api/classrooms/{cid}/heatmap", headers=_headers("student_a"))
        assert r_hm_s.status_code == 200

        # 5. Interactive Artifact Assignments RBAC + Fork Tracking
        r_forbid_assign = client.post(
            f"/api/classrooms/{cid}/assignments",
            headers=_headers("student_a"),
            json={"share_slug": "phys-em-03", "instructions": "student cannot assign"},
        )
        assert r_forbid_assign.status_code == 403

        r_assign = client.post(
            f"/api/classrooms/{cid}/assignments",
            headers=_headers("teacher_1"),
            json={
                "share_slug": "phys-em-03",
                "instructions": "请拖动磁感应强度 B 验证 R=mv/qB 并在讲堂完成迁移题。",
            },
        )
        assert r_assign.status_code == 201
        assignment = r_assign.json()
        aid = assignment["id"]

        # Student A opens the assigned artifact, without submitting any evidence.
        r_fork = client.post("/api/shares/phys-em-03/fork", headers=_headers("student_a"),
                             json={"assignment_id": aid, "classroom_id": cid,
                                   "assignment_created_at": assignment["created_at"]})
        assert r_fork.status_code == 201
        forked_session_id = r_fork.json()["session_id"]

        r_hm_after = client.get(f"/api/classrooms/{cid}/heatmap", headers=_headers("teacher_1"))
        assert r_hm_after.status_code == 200
        assignments = r_hm_after.json()["assignments"]
        assert len(assignments) == 1
        assert assignments[0]["share_slug"] == "phys-em-03"
        assert assignments[0]["forked_students"] == 1
        assert assignments[0]["interacted_students"] == assignments[0]["observed_students"] == 0
        assert assignments[0]["transfer_passed_students"] == 0
        assert assignments[0]["total_students"] == 1

        # Teacher deletes assignment
        r_del_a = client.delete(f"/api/classrooms/{cid}/assignments/{aid}", headers=_headers("teacher_1"))
        assert r_del_a.status_code == 200
        assert r_del_a.json()["deleted"] is True
    finally:
        # Clean up all test rows so demo DB stays spotless
        client.delete(f"/api/classrooms/{cid}", headers=_headers("teacher_1"))
        with Session(engine) as db:
            if created_wrong_id:
                w = db.get(WrongQuestion, created_wrong_id)
                if w:
                    db.delete(w)
            if created_node_id:
                gn = db.get(ExtractedConceptNode, created_node_id)
                if gn:
                    db.delete(gn)
            for sid in [created_session_id, forked_session_id]:
                if sid:
                    for ev in db.exec(select(LearningEvidence).where(LearningEvidence.session_id == sid)).all():
                        db.delete(ev)
                    for t in db.exec(select(LearningTurn).where(LearningTurn.session_id == sid)).all():
                        db.delete(t)
                    ls = db.get(LearningSession, sid)
                    if ls:
                        db.delete(ls)
            ot = db.get(User, other_teacher_id)
            if ot:
                db.delete(ot)
            db.commit()
