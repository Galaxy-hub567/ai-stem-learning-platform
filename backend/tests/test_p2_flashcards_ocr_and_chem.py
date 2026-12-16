"""
Orrery v4 P2 Integration Tests:
  1. Legacy SM-2 pure scheduling math + sync from ExtractedConceptNode
     + FSRS review without promotion of linked graph mastery.
  2. License-Clean Exam OCR splitter: multi-question Chinese Gaokao exam parsing & subject detection.
  3. Chemistry L3 native endpoint (`/api/harness/verify-chemistry`), public share & fork loop
     for `chemistry_scene` (`molecule_3d` & `equilibrium_shift`).
"""
from __future__ import annotations

from datetime import datetime, timezone

from fastapi.testclient import TestClient
from sqlmodel import Session, select

from app.database import create_db_and_tables, engine
from app.main import app
from app.models import ExtractedConceptNode, Flashcard, SharedArtifact, User
from app.routers.flashcards import apply_sm2_schedule
from app.services.chemistry_verifier import build_verified_chemistry_scene
from app.services.exam_ocr import guess_stem_subject, split_exam_questions


create_db_and_tables()
client = TestClient(app)


def _demo_headers() -> dict[str, str]:
    with Session(engine) as db:
        u = db.exec(select(User).where(User.role == "student")).first() or db.exec(select(User)).first()
        assert u is not None
        return {"X-User-Id": u.id}


def test_sm2_spaced_repetition_math():
    t0 = datetime(2026, 12, 15, 8, 0, tzinfo=timezone.utc)
    # First Good review -> 1 day
    ef1, iv1, r1, due1 = apply_sm2_schedule(ease_factor=2.5, interval_days=0, repetitions=0, rating=3, now=t0)
    assert iv1 == 1 and r1 == 1 and (due1 - t0).days == 1

    # Second Good review -> 6 days
    ef2, iv2, r2, due2 = apply_sm2_schedule(ease_factor=ef1, interval_days=iv1, repetitions=r1, rating=3, now=due1)
    assert iv2 == 6 and r2 == 2 and (due2 - due1).days == 6

    # Third Easy review -> grows further
    ef3, iv3, r3, _ = apply_sm2_schedule(ease_factor=ef2, interval_days=iv2, repetitions=r2, rating=4, now=due2)
    assert iv3 > iv2 and r3 == 3 and ef3 >= ef2

    # Lapse (Again=1) -> resets reps to 0 and schedules 10 minutes
    ef4, iv4, r4, due4 = apply_sm2_schedule(ease_factor=ef3, interval_days=iv3, repetitions=r3, rating=1, now=due2)
    assert iv4 == 0 and r4 == 0 and int((due4 - due2).total_seconds()) == 600
    assert ef4 >= 1.3


def test_flashcards_sync_and_review_lifecycle():
    headers = _demo_headers()
    uid = headers["X-User-Id"]
    test_slug = "p2-test-le-chatelier-node"

    with Session(engine) as db:
        node = ExtractedConceptNode(
            user_id=uid,
            slug=test_slug,
            title="勒夏特列原理与催化剂不变性",
            statement="催化剂同等降低正逆反应活化能，缩短达平衡时间，但不改变平衡常数 K 与平衡转化率。",
            subject="chemistry",
            cluster_label="化学平衡专题",
            source_type="session",
            source_ref="session:999",
            mastery="learning",
        )
        db.add(node)
        db.commit()

    card_id = None
    try:
        r_sync = client.post("/api/flashcards/sync", headers=headers)
        assert r_sync.status_code == 200
        assert r_sync.json()["added"] >= 1

        r_due = client.get("/api/flashcards/due?subject=chemistry", headers=headers)
        assert r_due.status_code == 200
        matched = [c for c in r_due.json()["due"] if c["source_node_slug"] == test_slug]
        assert len(matched) == 1
        card_id = matched[0]["id"]

        # v7 uses official FSRS steps. Recall is independent of transfer mastery.
        r_rev1 = client.post(f"/api/flashcards/{card_id}/review", headers=headers, json={"rating": 3})
        assert r_rev1.status_code == 200 and r_rev1.json()["interval_days"] == 0
        first = r_rev1.json()
        assert first["scheduler_version"] == "fsrs5" and first["fsrs_step"] == 1
        assert (datetime.fromisoformat(first["due_at"]) - datetime.fromisoformat(first["last_reviewed_at"])).total_seconds() == 600

        r_rev2 = client.post(f"/api/flashcards/{card_id}/review", headers=headers, json={"rating": 3})
        assert r_rev2.status_code == 200 and r_rev2.json()["interval_days"] == 4
        assert r_rev2.json()["fsrs_state"] == 2 and r_rev2.json()["fsrs_stability"] > first["fsrs_stability"]

        with Session(engine) as db:
            refreshed = db.exec(
                select(ExtractedConceptNode).where(
                    ExtractedConceptNode.user_id == uid,
                    ExtractedConceptNode.slug == test_slug,
                )
            ).first()
            assert refreshed is not None and refreshed.mastery == "learning"
    finally:
        if card_id:
            client.delete(f"/api/flashcards/{card_id}", headers=headers)
        with Session(engine) as db:
            n = db.exec(
                select(ExtractedConceptNode).where(
                    ExtractedConceptNode.user_id == uid,
                    ExtractedConceptNode.slug == test_slug,
                )
            ).first()
            if n:
                db.delete(n)
            db.commit()


def test_exam_ocr_question_splitter():
    sample_exam = (
        "1. 已知含参函数 $f(x) = a e^x - x^2$，讨论 $f(x)$ 在区间 $[-2, 2]$ 上的单调性与极值点个数。\n\n"
        "2. 如图所示，带电粒子以初速度 $v_0=4\\,\\text{m/s}$ 垂直进入匀强电场与匀强磁场组合场，求其在磁场中做圆周运动的半径 $R$。\n\n"
        "3. 工业合成氨反应 $\\text{N}_2(g) + 3\\text{H}_2(g) \\rightleftharpoons 2\\text{NH}_3(g)$ 在恒温恒压下加入催化剂，判断平衡转化率是否改变。"
    )
    qs = split_exam_questions(sample_exam)
    assert len(qs) == 3
    assert qs[0]["subject"] == "math"
    assert qs[1]["subject"] == "physics"
    assert qs[2]["subject"] == "chemistry"
    assert len(qs[0]["formulas"]) >= 1
    assert guess_stem_subject("乙烯分子 C2H4 的杂化方式与键角") == "chemistry"


def test_chemistry_verify_and_public_share_fork():
    headers = _demo_headers()
    r_v = client.post(
        "/api/harness/verify-chemistry",
        headers=headers,
        json={"model_kind": "molecule_3d", "molecule_id": "H2O"},
    )
    assert r_v.status_code == 200
    assert r_v.json()["verified"] is True

    # Public verify endpoint without auth
    r_pub_v = client.post(
        "/api/shares/public/verify-chemistry",
        json={"model_kind": "equilibrium_shift", "params": {"temp_k": 673, "pressure_atm": 8.0, "n_n2": 1.0, "n_h2": 3.0, "catalyst": 2.0}},
    )
    assert r_pub_v.status_code == 200 and r_pub_v.json()["verified"] is True

    scene = build_verified_chemistry_scene("甲烷 CH4 与水 H2O 分子的 3D 空间构型与键角")
    r_sh = client.post(
        "/api/shares",
        headers=headers,
        json={
            "subject": "chemistry",
            "artifact_kind": "chemistry_scene",
            "title": scene["title"],
            "payload": scene,
            "verification": scene["verification"],
        },
    )
    assert r_sh.status_code == 201
    slug = r_sh.json()["slug"]
    forked_sid = None
    try:
        assert client.get(f"/api/shares/{slug}").status_code == 200
        r_fk = client.post(f"/api/shares/{slug}/fork", headers=headers)
        assert r_fk.status_code == 201
        forked_sid = r_fk.json()["session_id"]
        sess = client.get(f"/api/harness/sessions/{forked_sid}", headers=headers).json()
        assert any((t.get("widget") or {}).get("kind") == "chemistry_scene" for t in sess["turns"])
    finally:
        if forked_sid:
            client.delete(f"/api/harness/sessions/{forked_sid}", headers=headers)
        with Session(engine) as db:
            row = db.exec(select(SharedArtifact).where(SharedArtifact.slug == slug)).first()
            if row:
                db.delete(row)
                db.commit()
