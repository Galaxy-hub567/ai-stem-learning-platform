import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session

PROJECT_ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = PROJECT_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.database import _build_engine, get_session
from app.main import app
from init_db import seed_all


@pytest.fixture()
def env(tmp_path):
    db_url = f"sqlite:///{(tmp_path / 'phase4_v3_test.db').as_posix()}"
    eng = _build_engine(db_url)
    seed_all(eng)

    def _override_session():
        with Session(eng) as session:
            yield session

    app.dependency_overrides[get_session] = _override_session
    with TestClient(app) as tc:
        yield tc, eng
    app.dependency_overrides.clear()
    eng.dispose()


def test_real_auth_register_login_and_bearer_isolation(env):
    client, _ = env

    # Demo user login works with default password 123456
    r_demo = client.post("/api/auth/login", json={"username": "student_a", "password": "123456"})
    assert r_demo.status_code == 200
    demo_tok = r_demo.json()["access_token"]
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {demo_tok}"}).json()["id"] == "student_a"

    # Wrong password rejected
    assert client.post("/api/auth/login", json={"username": "student_a", "password": "wrong"}).status_code == 401

    # Register new teacher & new student
    r_reg_t = client.post(
        "/api/auth/register",
        json={
            "username": "new_teacher_li",
            "password": "password123",
            "display_name": "李老师",
            "role": "teacher",
            "province_code": "ZJ",
            "grade": "高三",
        },
    )
    assert r_reg_t.status_code == 201
    t_token = r_reg_t.json()["access_token"]

    # Duplicate username rejected 409
    assert (
        client.post(
            "/api/auth/register",
            json={
                "username": "new_teacher_li",
                "password": "password123",
                "display_name": "重复",
                "role": "teacher",
            },
        ).status_code
        == 409
    )

    r_reg_s = client.post(
        "/api/auth/register",
        json={
            "username": "new_stu_zhou",
            "password": "password123",
            "display_name": "周同学",
            "role": "student",
            "province_code": "ZJ",
            "grade": "高二",
        },
    )
    assert r_reg_s.status_code == 201
    s_token = r_reg_s.json()["access_token"]
    s_id = r_reg_s.json()["user"]["id"]

    # Bearer auth works across business endpoints (e.g. classrooms)
    r_cls = client.post(
        "/api/classrooms",
        headers={"Authorization": f"Bearer {t_token}"},
        json={"name": "浙江物理尖子班", "subject": "physics", "province_code": "ZJ", "grade": "高二"},
    )
    assert r_cls.status_code == 201
    cls_id = r_cls.json()["id"]
    invite_code = r_cls.json()["invite_code"]
    assert len(invite_code) == 6

    r_join = client.post(
        "/api/classrooms/join",
        headers={"Authorization": f"Bearer {s_token}"},
        json={"invite_code": invite_code},
    )
    assert r_join.status_code == 200 and r_join.json()["member_count"] == 1

    r_det = client.get(f"/api/classrooms/{cls_id}", headers={"Authorization": f"Bearer {t_token}"})
    assert r_det.status_code == 200
    assert r_det.json()["members"][0]["student_id"] == s_id

    # Student leaves classroom cleanly
    assert (
        client.delete(
            f"/api/classrooms/{cls_id}/members/{s_id}",
            headers={"Authorization": f"Bearer {s_token}"},
        ).status_code
        == 200
    )


def test_textbook_import_whole_book_analysis_sse_lecture_and_dynamic_feed(env):
    client, _ = env

    # 3 built-in STEM textbooks seeded
    tbs = client.get("/api/textbooks", headers={"X-User-Id": "student_a"}).json()
    assert len(tbs) >= 3
    assert {t["subject"] for t in tbs} >= {"math", "physics", "chemistry"}

    # Student imports a custom textbook text -> auto chapter splitting
    r_imp = client.post(
        "/api/textbooks/import-text",
        headers={"X-User-Id": "student_a"},
        json={
            "title": "自定义电磁学精读课本",
            "subject": "physics",
            "province_code": "GD",
            "grade_hint": "高二",
            "content_text": (
                "# 第1章 洛伦兹力与带电粒子圆周运动\n"
                "带电粒子以速度 $v$ 垂直进入磁感应强度 $B$ 的匀强磁场，轨道半径 $R=\\frac{mv}{qB}$。\n\n"
                "# 第2章 法拉第电磁感应定律\n"
                "感应电动势 $E=n\\frac{\\Delta\\Phi}{\\Delta t}$，导体棒切割磁感线满足 $E=BLv$。"
            ),
        },
    )
    assert r_imp.status_code == 201
    tb_id = r_imp.json()["id"]
    assert len(r_imp.json()["chapters"]) == 2

    # Whole-book deep analysis
    r_ana = client.post(f"/api/textbooks/{tb_id}/analyze", headers={"X-User-Id": "student_a"})
    assert r_ana.status_code == 200
    assert len(r_ana.json()["chapter_weights"]) == 2
    assert len(r_ana.json()["study_roadmap"]) == 3

    # Real-time SSE streaming AI textbook lecture
    with client.stream(
        "POST",
        f"/api/textbooks/{tb_id}/explain-stream",
        headers={"X-User-Id": "student_a"},
        json={"chapter_index": 0, "style": "intuitive", "question": "为什么半径公式和速度成正比？"},
    ) as resp:
        assert resp.status_code == 200
        body = "".join(resp.iter_text())
        assert '"delta"' in body and '"done": true' in body

    # Lecture history persisted & isolated per user
    hist_a = client.get(f"/api/textbooks/{tb_id}/lectures?chapter_index=0", headers={"X-User-Id": "student_a"}).json()
    assert len(hist_a) == 2
    assert client.get(f"/api/textbooks/{tb_id}", headers={"X-User-Id": "student_b"}).status_code == 404

    # Deleting a textbook WITH existing lecture history must succeed cleanly (no FK error!)
    r_del_tb = client.delete(f"/api/textbooks/{tb_id}", headers={"X-User-Id": "student_a"})
    assert r_del_tb.status_code == 200 and r_del_tb.json()["deleted"] is True

    # Dynamic Resource Push Feed per subject
    feed = client.get("/api/resources/feed?subject=physics", headers={"X-User-Id": "student_a"}).json()
    assert feed["subject"] == "physics"
    assert len(feed["handbooks"]) >= 5
    assert len(feed["open_platforms"]) >= 2
    assert len(feed["recommended_quizzes"]) >= 5
    assert len(feed["textbooks"]) >= 1


def test_gpt_subscription_codex_cli_and_lecture_management(env):
    client, _ = env
    # 1) codex_cli preset listed first without API key requirement
    providers = client.get("/api/llm/providers", headers={"X-User-Id": "student_a"}).json()
    codex = next((p for p in providers if p["id"] == "codex_cli"), None)
    assert codex is not None
    assert codex["requires_api_key"] is False
    assert codex["default_base_url"] == "local://codex-cli"

    # 2) Saving codex_cli config succeeds without API key or http URL
    r_save = client.put(
        "/api/llm/config",
        headers={"X-User-Id": "student_a"},
        json={
            "provider": "codex_cli",
            "base_url": "local://codex-cli",
            "model_name": "gpt-6.3-astra",
            "temperature": 0.3,
        },
    )
    assert r_save.status_code == 200
    assert r_save.json()["provider"] == "codex_cli"
    assert r_save.json()["source"] == "user_byok"

    # Clean up config so subsequent tests stay isolated
    assert client.delete("/api/llm/config", headers={"X-User-Id": "student_a"}).status_code == 200

    # 3) ChatGPT Web import-lecture & clear-chapter-lectures endpoints
    books = client.get("/api/textbooks", headers={"X-User-Id": "student_a"}).json()
    assert len(books) >= 1
    tb_id = books[0]["id"]

    r_web = client.post(
        f"/api/textbooks/{tb_id}/import-lecture",
        headers={"X-User-Id": "student_a"},
        json={
            "chapter_index": 0,
            "question": "请用直觉讲透导数的几何意义",
            "answer_md": "导数 $f'(x_0)$ 表示曲线在点 $(x_0, f(x_0))$ 处的切线斜率。",
            "source_label": "ChatGPT 网页订阅精讲",
        },
    )
    assert r_web.status_code == 200
    assert r_web.json()["mode"] == "chatgpt_web"

    hist = client.get(f"/api/textbooks/{tb_id}/lectures?chapter_index=0", headers={"X-User-Id": "student_a"}).json()
    assert any(m["mode"] == "chatgpt_web" for m in hist)

    r_clear = client.delete(
        f"/api/textbooks/{tb_id}/lectures?chapter_index=0",
        headers={"X-User-Id": "student_a"},
    )
    assert r_clear.status_code == 200
    assert r_clear.json()["deleted"] >= 2
    hist_after = client.get(
        f"/api/textbooks/{tb_id}/lectures?chapter_index=0",
        headers={"X-User-Id": "student_a"},
    ).json()
    assert hist_after == []


def test_relay_catalog_constellation_chains_and_dynamic_visual_studio(env):
    client, _ = env
    h = {"X-User-Id": "student_a"}

    # 1) Multi-provider relay vault & instant inline model switch
    r_cred = client.put(
        "/api/llm/credentials/deepseek",
        headers=h,
        json={"api_key": "sk-test-deepseek-9999", "custom_models": ["deepseek-reasoner"]},
    )
    assert r_cred.status_code == 200
    assert r_cred.json()["configured"] is True

    cat = client.get("/api/llm/catalog", headers=h).json()
    assert len(cat["subscriptions"]) >= 1
    assert any(m["provider"] == "chatgpt_oauth" for m in cat["models"])
    assert any(m["provider"] == "deepseek" and m["available"] for m in cat["models"])

    # Switch between API and Subscription inline with reasoning effort
    r_sw1 = client.post(
        "/api/llm/switch",
        headers=h,
        json={"provider": "deepseek", "model_name": "deepseek-reasoner", "reasoning_effort": "high"},
    )
    assert r_sw1.status_code == 200
    assert r_sw1.json()["provider"] == "deepseek"
    assert r_sw1.json()["reasoning_effort"] == "high"

    r_sw2 = client.post(
        "/api/llm/switch",
        headers=h,
        json={"provider": "codex_cli", "model_name": "gpt-6.2-sol", "reasoning_effort": "high"},
    )
    assert r_sw2.status_code == 200
    assert r_sw2.json()["provider"] == "codex_cli"
    assert r_sw2.json()["model_name"] == "gpt-6.2-sol"

    # Clean up saved credential so demo mode tests stay clean
    assert client.delete("/api/llm/credentials/deepseek", headers=h).status_code == 200
    assert client.delete("/api/llm/config", headers=h).status_code == 200

    # 2) Knowledge graph prerequisite chains
    kg = client.get("/api/knowledge-graph", headers=h).json()
    assert len(kg["chains"]) >= 6
    assert any(l["relation"] == "前置依赖" for l in kg["links"])

    # 3) Generative dynamic interactive physics simulation + video recorder
    vis = client.post(
        "/api/visuals/generate",
        headers=h,
        json={
            "subject": "physics",
            "chapter_title": "带电粒子在组合场中的运动",
            "problem_text": "质量为m的带电粒子以初速度v0=5.0m/s进入E=2.0N/C的匀强电场，随后垂直进入B=1.5T的匀强磁场做圆周运动，求轨迹半径与偏转角。",
        },
    )
    assert vis.status_code == 200
    vdata = vis.json()
    assert vdata["scene_type"] == "em_particle"
    assert len(vdata["stages"]) >= 2
    assert "MediaRecorder" in vdata["html"]
    assert "function renderFrame" in vdata["html"]


def test_chatgpt_browser_oauth_pkce_flow_endpoints(env):
    client, _ = env
    h = {"X-User-Id": "student_a"}

    r_accts = client.get("/api/oauth/chatgpt/accounts", headers=h)
    assert r_accts.status_code == 200
    assert r_accts.json()["connected"] is False

    r_start = client.post("/api/oauth/chatgpt/start", headers=h, json={"allow_background": True})
    assert r_start.status_code == 200
    data = r_start.json()
    assert data["auth_url"].startswith("https://auth.openai.com/api/accounts/authorize?")
    assert "code_challenge_method=S256" in data["auth_url"]
    assert "dynamic_agent_client" in data["auth_url"]
    assert "chatgpt.tokens.use.direct" in data["auth_url"]

    r_st = client.get(f"/api/oauth/chatgpt/status/{data['session_id']}", headers=h)
    assert r_st.status_code == 200
    assert r_st.json()["status"] == "pending"


def test_learnharness_prober_plan_teacher_demo_and_extraction_graph(env, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "llm_api_key", "")
    monkeypatch.setattr(settings, "llm_provider", "deepseek")
    client, _ = env
    h = {"X-User-Id": "student_a"}

    # 0) Zero-fake-graph guarantee: brand-new user starts with 0 nodes (knowledge chain is an OUTCOME!)
    r_g0 = client.get("/api/harness/graph", headers=h)
    assert r_g0.status_code == 200
    assert r_g0.json()["stats"]["total_nodes"] == 0
    assert r_g0.json()["nodes"] == []

    # 1) Normal opening persists the prompt, then discloses an unconfigured model.
    lesson = {"topic": "带电粒子在匀强磁场中的圆周运动", "subject": "physics", "mode": "teach"}
    r_s = client.post("/api/harness/sessions", headers=h, json=lesson)
    assert r_s.status_code == 201
    sdata = r_s.json()
    assert sdata["phase"] == "probing"
    assert [t["role"] for t in sdata["turns"]] == ["user", "assistant"]
    opening, reply = sdata["turns"]
    assert opening["content_md"] == lesson["topic"]
    assert reply["mode"] == "unconfigured" and reply["widget"] is None
    assert "尚未连接大模型" in reply["content_md"]
    history = client.get(f"/api/harness/sessions/{sdata['id']}", headers=h)
    assert history.status_code == 200
    assert history.json()["turns"] == sdata["turns"]

    # Only an explicit offline run should generate a demo probe.
    deferred = client.post("/api/harness/sessions", headers=h, json={**lesson, "defer_run": True})
    assert deferred.status_code == 201
    sid = deferred.json()["id"]
    assert [t["role"] for t in deferred.json()["turns"]] == ["user"]
    initial = client.post(
        f"/api/harness/sessions/{sid}/respond",
        headers=h,
        json={"initial_run": True, "allow_offline_fallback": True},
    )
    assert initial.status_code == 200
    turns = initial.json()["turns"]
    assert [t["role"] for t in turns] == ["user", "assistant"]
    assert turns[0]["id"] == deferred.json()["turns"][0]["id"]
    probe_turn = turns[1]
    assert probe_turn["mode"] == "demo_engine"
    assert probe_turn["widget"]["kind"] == "quiz"
    assert probe_turn["widget"]["role"] == "probe"
    assert probe_turn["widget"]["allow_dont_know"] is True

    # 2) A magnetic-field lesson opens a verified native physics lab.
    r_r1 = client.post(
        f"/api/harness/sessions/{sid}/respond",
        headers=h,
        json={
            "answer": {"turn_id": probe_turn["id"], "choice_id": "a", "thinking": "洛伦兹力始终垂直速度"},
            "allow_offline_fallback": True,
        },
    )
    assert r_r1.status_code == 200
    s2 = r_r1.json()
    assert s2["phase"] == "teaching"
    assert len(s2["plan"]["nodes"]) >= 4
    demo_turn = next((t for t in s2["turns"] if t["role"] == "demo_artifact"), None)
    assert demo_turn is not None
    assert demo_turn["widget"]["kind"] == "physics_scene"
    scene = demo_turn["widget"]["scene"]
    assert scene["model_kind"] == "charged_particle_em"
    assert scene["verification"]["verified"] is True
    assert scene["verification"]["metrics"]["radius_m"] > 0

    # 2b) A local greeting cannot advance the lesson. A subject question requires a model.
    greeting = client.post(f"/api/harness/sessions/{sid}/respond", headers=h, json={"message": "你是什么模型"})
    assert greeting.status_code == 200
    assert greeting.json()["turns"][-1]["mode"] == "demo_engine"
    assert greeting.json()["plan"] == s2["plan"]
    r_honest = client.post(
        f"/api/harness/sessions/{sid}/respond",
        headers=h,
        json={"message": "磁场中的洛伦兹力为什么不做功？"},
    )
    assert r_honest.status_code == 200
    last_ai = r_honest.json()["turns"][-1]
    assert last_ai["mode"] == "unconfigured"
    assert "尚未连接大模型" in last_ai["content_md"]
    assert r_honest.json()["plan"]["nodes"][0]["status"] == "current"

    # 3) An explanation triggers a transfer check. It cannot certify mastery on its own.
    teach_turn = next(t for t in reversed(s2["turns"]) if t["role"] == "assistant" and t["widget"])
    r_r2 = client.post(
        f"/api/harness/sessions/{sid}/respond",
        headers=h,
        json={
            "answer": {"turn_id": teach_turn["id"], "text": "先找圆心和磁场边界，再套用 R=mv/qB"},
            "allow_offline_fallback": True,
        },
    )
    assert r_r2.status_code == 200
    s3 = r_r2.json()
    assert s3["plan"]["nodes"][0]["status"] == "current"
    assert s3["evidence"]["stages_done"]["explain"] is True
    assert s3["evidence"]["transfer_passed"] is False
    transfer = s3["turns"][-1]["widget"]
    assert transfer["kind"] == "quiz" and transfer["role"] == "transfer"
    assert transfer["is_fallback_template"] is True
    assert "correct_id" not in transfer

    # 4) Extract text/notes directly into personal constellation graph ("Extract files...")
    r_ext = client.post(
        "/api/harness/extract-text",
        headers=h,
        json={
            "title": "电磁感应双杆笔记",
            "subject": "physics",
            "content": "光滑等距双杆切割磁感线满足动量守恒 m1v0=(m1+m2)v共。\n感应电荷量 q=nΔΦ/R总。\n系统焦耳热等于动能减少量。",
        },
    )
    assert r_ext.status_code == 200
    assert r_ext.json()["added_nodes"] >= 2

    # 5) Constellation graph contains ONLY real earned nodes (no fake curriculum nodes!)
    r_g = client.get("/api/harness/graph", headers=h)
    assert r_g.status_code == 200
    g = r_g.json()
    assert g["stats"]["personal_nodes"] >= 2
    assert g["stats"]["total_nodes"] == g["stats"]["personal_nodes"]
    assert all(n["source_type"] in {"session", "file"} for n in g["nodes"])


def test_agent_skills_registry_sim_builder_and_video_director(env):
    client, _ = env
    h = {"X-User-Id": "student_a"}

    # 1) SkillRegistry discovers all 4 real SKILL.md files on disk
    r_sk = client.get("/api/skills", headers=h)
    assert r_sk.status_code == 200
    names = {s["name"] for s in r_sk.json()["skills"]}
    assert {
        "pedagogy-harness",
        "interactive-sim-builder",
        "explainer-video-director",
        "knowledge-chain-extractor",
    }.issubset(names)

    # 2a) Zero-deception gate: unconfigured user gets HTTP 428 instead of silent fake template!
    r_blocked = client.post(
        "/api/skills/sim/generate",
        headers=h,
        json={
            "subject": "math",
            "problem_text": "讨论函数 f(x) = x^3 - 3*a*x + 1 的极值与实根零点变化过程",
        },
    )
    assert r_blocked.status_code == 428

    # 2b) Explicit offline compiler test: compiles & node-verifies custom f(x)
    r_math = client.post(
        "/api/skills/sim/generate",
        headers=h,
        json={
            "subject": "math",
            "problem_text": "讨论函数 f(x) = x^3 - 3*a*x + 1 的极值与实根零点变化过程",
            "allow_offline_fallback": True,
        },
    )
    assert r_math.status_code == 200
    md = r_math.json()
    assert md["verified"] is True
    assert md["engine_mode"] == "math_expr_compiler"
    assert "x^3 - 3*a*x + 1" in md["html"]
    assert "__zhixuBridgeReady" in md["html"]

    # 3) explainer-video-director builds a verified 3b1b storyboard HTML player + valid Manim Python script
    r_vid = client.post(
        "/api/skills/video/generate",
        headers=h,
        json={
            "subject": "physics",
            "problem_text": "带电粒子以初速度v0=5m/s垂直进入匀强磁场B=1.2T偏转的临界几何问题",
            "allow_offline_fallback": True,
        },
    )
    assert r_vid.status_code == 200
    vd = r_vid.json()
    assert vd["verified"] is True
    assert len(vd["storyboard"]["scenes"]) >= 4
    assert "class ProblemExplainerScene(Scene):" in vd["manim_code"]
    assert "__zhixuBridgeReady" in vd["html"]

    # 4) Multimodal paste-image flow: defer_run instant creation + SSE stream + image-only skill request
    tiny_png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
    r_img_sess = client.post(
        "/api/harness/sessions",
        headers=h,
        json={"topic": "", "subject": "physics", "mode": "teach", "defer_run": True, "image_data_url": tiny_png},
    )
    assert r_img_sess.status_code == 201
    turns = r_img_sess.json()["turns"]
    assert len(turns) == 1
    assert turns[0]["role"] == "user" and turns[0]["widget"]["kind"] == "user_image"

    r_stream = client.post(
        f"/api/harness/sessions/{r_img_sess.json()['id']}/stream",
        headers=h,
        json={"initial_run": True},
    )
    assert r_stream.status_code == 200
    assert "event: status" in r_stream.text
    assert "event: session" in r_stream.text
    assert "event: done" in r_stream.text

    r_img_sim = client.post(
        "/api/skills/sim/generate",
        headers=h,
        json={"problem_text": "", "subject": "physics", "image_data_url": tiny_png, "allow_offline_fallback": True},
    )
    assert r_img_sim.status_code == 200
    assert r_img_sim.json()["verified"] is True
