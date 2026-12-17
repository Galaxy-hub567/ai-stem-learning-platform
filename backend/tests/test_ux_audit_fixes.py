"""Regression tests for all backend bugs uncovered in the full-app GPT-6.3 UX/functional audit."""
from __future__ import annotations

import json
import uuid
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session

from app.database import engine
from app.llm import providers as llm_providers
from app.llm import service as llm_service
from app.llm import validator as llm_validator
from app.main import app
from app.models import (
    Answer,
    AsyncTask,
    Classroom,
    ClassroomMember,
    ExtractedConceptNode,
    Question,
    Quiz,
    Submission,
    Textbook,
    User,
    UserLLMConfig,
    utc_now,
)
from app.routers import textbooks as textbooks_router
from app.services import exam_ocr, harness_engine, harness_runtime
from app import worker_handlers

client = TestClient(app)


def _register_user(role: str, prefix: str = "ux") -> tuple[str, dict[str, str]]:
    uname = f"{prefix}_{role[:3]}_{uuid.uuid4().hex[:8]}"
    r = client.post(
        "/api/auth/register",
        json={
            "username": uname,
            "password": "Password123!",
            "display_name": f"{prefix}_{role}",
            "role": role,
            "province_code": "GD",
            "grade": "高三",
        },
    )
    assert r.status_code == 201, r.text
    data = r.json()
    return data["user"]["id"], {"Authorization": f"Bearer {data['access_token']}"}


def test_validator_all_stem_json_and_schema_edge_cases():
    # 1. Missing MCQ options MUST fail Pydantic validation (validate_default=True)
    with pytest.raises(Exception):
        llm_validator.GeneratedQuestion.model_validate(
            {"stem": "求解方程 x^2 = 4", "answer": "A", "explanation": "直接开方"}
        )

    # 2. Escaped quote right before `}` inside string MUST parse cleanly
    parsed_q = llm_validator.extract_and_parse_json(
        r'{"feedback":"say \"x\"} here \sqrt{2}","total_score":1}'
    )
    assert parsed_q["total_score"] == 1
    assert 'say "x"}' in parsed_q["feedback"]

    # 3. Trailing-comma removal MUST NOT alter commas inside JSON string literals
    parsed_c = llm_validator.extract_and_parse_json(
        r'{"feedback":"a,] \sqrt{2}","total_score":1,}'
    )
    assert parsed_c["feedback"].startswith("a,] ")

    # 4. Valid JSON `\number` (\n + umber) MUST stay newline + "umber", NOT corrupted by `\nu`
    parsed_n = llm_validator.extract_and_parse_json(r'{"feedback":"line\number","total_score":1}')
    assert parsed_n["feedback"] == "line\number"

    # 5. Leading non-JSON bracket `[OK]` skipped to find real JSON object
    parsed_pref = llm_validator.extract_and_parse_json('[OK] {"total_score":1,"feedback":"ok"}')
    assert parsed_pref == {"total_score": 1, "feedback": "ok"}

    # 6. Valid JSON containing triple backticks inside a string parses directly
    raw_fenced_inner = json.dumps({"feedback": "示例：\n```python\nprint(1)\n```", "total_score": 2}, ensure_ascii=False)
    parsed_inner = llm_validator.extract_and_parse_json(raw_fenced_inner)
    assert "```python" in parsed_inner["feedback"]

    # 7. Truncated OCR JSON with `question_md` is recovered
    trunc_ocr = (
        '{"raw_markdown":"1. 已知函数","questions":['
        '{"index":1,"subject":"math","title":"求导","question_md":"已知 $f(x)=x^2$，求导。","formulas":["$f(x)=x^2$"]},'
        '{"index":2,"subject":"math","title":"残缺'
    )
    parsed_ocr = llm_validator.extract_and_parse_json(trunc_ocr)
    assert len(parsed_ocr["questions"]) == 1
    assert parsed_ocr["questions"][0]["question_md"].startswith("已知")

    # 8. Step grading clamps each step's awarded score to max_points before calculating & displaying
    graded = llm_validator.validate_short_grade(
        json.dumps(
            {
                "total_score": 9,
                "step_breakdown": [{"step": "第一步", "awarded": 9, "max_points": 2, "comment": "ok"}],
                "feedback": "良好",
            },
            ensure_ascii=False,
        ),
        max_score=5.0,
    )
    assert graded.total_score == 2.0
    assert graded.step_breakdown[0].awarded == 2.0


def test_compat_retry_and_empty_choices_and_solve_image_schema(monkeypatch):
    calls: list[dict] = []

    class FakeCompletions:
        def create(self, **kwargs):
            calls.append(dict(kwargs))
            if "max_tokens" in kwargs:
                raise RuntimeError("Unsupported parameter: max_tokens, use max_completion_tokens")
            if "response_format" in kwargs:
                raise RuntimeError("response_format json_object is not supported")
            if "temperature" in kwargs:
                raise RuntimeError("temperature is not supported for this model")
            return SimpleNamespace(
                choices=[SimpleNamespace(message=SimpleNamespace(content='{"ok": true}'))]
            )

    fake_client = SimpleNamespace(chat=SimpleNamespace(completions=FakeCompletions()))
    resp = llm_providers.create_chat_completion_compat(
        fake_client,  # type: ignore[arg-type]
        {
            "model": "o3",
            "messages": [{"role": "user", "content": "hi"}],
            "max_tokens": 128,
            "response_format": {"type": "json_object"},
            "temperature": 0.2,
        },
    )
    assert resp.choices[0].message.content == '{"ok": true}'
    assert len(calls) == 4
    assert "max_completion_tokens" in calls[-1]
    assert "response_format" not in calls[-1]
    assert "temperature" not in calls[-1]

    # Empty choices in test_llm_connection MUST fail cleanly
    empty_client = SimpleNamespace(
        chat=SimpleNamespace(completions=SimpleNamespace(create=lambda **_k: SimpleNamespace(choices=[])))
    )
    monkeypatch.setattr(llm_providers, "create_openai_client", lambda *_a, **_k: empty_client)
    cfg = llm_providers.ResolvedLLMConfig(
        source="user_byok",
        provider="openai",
        base_url="https://api.example.com/v1",
        model_name="gpt-5",
        api_key="sk-test",
        temperature=0.2,
    )
    ok, _, msg, _ = llm_providers.test_llm_connection(cfg)
    assert ok is False
    assert "空" in msg

    # solve_image_with_llm rejects empty `{}` on every provider path
    monkeypatch.setattr(llm_service, "run_chatgpt_oauth_responses", lambda **_k: "{}")
    oauth_cfg = llm_providers.ResolvedLLMConfig(
        source="user_byok",
        provider="chatgpt_oauth",
        base_url="https://chatgpt.com/backend-api/codex/responses",
        model_name="gpt-6.3-astra",
        api_key="oauth",
        temperature=0.2,
        user_id="u1",
    )
    with pytest.raises(ValueError, match="识题结果不完整"):
        llm_service.solve_image_with_llm(oauth_cfg, subject="math", province_name="广东", problem_text="1+1=?")

    # String-valued `steps` normalizes cleanly to a 1-element list (never split into characters)
    monkeypatch.setattr(
        llm_service,
        "run_chatgpt_oauth_responses",
        lambda **_k: json.dumps(
            {
                "recognized_stem": "求导",
                "steps": "第一步求导得 2x",
                "final_answer": "2x",
                "knowledge_points": "导数",
                "pitfalls": None,
            },
            ensure_ascii=False,
        ),
    )
    solved = llm_service.solve_image_with_llm(oauth_cfg, subject="math", province_name="广东", problem_text="x^2 求导")
    assert solved["steps"] == ["第一步求导得 2x"]
    assert solved["knowledge_points"] == ["导数"]
    assert solved["pitfalls"] == []


def test_worker_rejects_short_questions_for_adaptive_and_retries_missing_count(monkeypatch):
    cfg = llm_providers.ResolvedLLMConfig(
        source="user_byok",
        provider="deepseek",
        base_url="https://api.deepseek.com/v1",
        model_name="deepseek-chat",
        api_key="sk-test",
        temperature=0.2,
    )
    responses = iter(
        [
            # Truncated after 1 valid MCQ when 2 were requested
            '{"questions":[{"q_type":"mcq","stem":"第一道完整力学题干测试","options":["1","2","3","4"],"answer":"A","explanation":"受力分析正确","knowledge_point":"力学","difficulty":2,"max_score":5},{"q_type":"mcq","stem":"残缺',
            # Second call supplies the missing MCQ
            '{"questions":[{"q_type":"mcq","stem":"第二道完整电磁题干测试","options":["5","6","7","8"],"answer":"B","explanation":"安培力方向正确","knowledge_point":"磁场","difficulty":2,"max_score":5}]}',
        ]
    )
    monkeypatch.setattr(llm_service, "_call_chat_json", lambda *_a, **_k: next(responses))
    qs = llm_service.generate_questions_with_llm(
        cfg, "sys", "usr", max_retries=2, expected_mcq=2, expected_short=0, require_mcq_only=True
    )
    assert len(qs) == 2
    assert all(q.q_type == "mcq" for q in qs)

    # Returning ONLY a short question when require_mcq_only=True must fail cleanly without raw English
    monkeypatch.setattr(
        llm_service,
        "_call_chat_json",
        lambda *_a, **_k: json.dumps(
            {
                "questions": [
                    {
                        "q_type": "short",
                        "stem": "请推导动能定理的完整过程",
                        "options": [],
                        "answer": "W=ΔEk",
                        "explanation": "牛顿第二定律积分",
                        "knowledge_point": "动能定理",
                        "difficulty": 2,
                        "max_score": 10,
                    }
                ]
            },
            ensure_ascii=False,
        ),
    )
    with pytest.raises(ValueError) as exc_info:
        llm_service.generate_questions_with_llm(
            cfg, "sys", "usr", max_retries=0, expected_mcq=1, expected_short=0, require_mcq_only=True
        )
    assert "选择题" in str(exc_info.value)


def test_harness_strict_boolean_advance_unique_transfer_ids_and_no_unwanted_demo_fallback(monkeypatch):
    # 1. Duplicate IDs `a, a, b` in transfer quiz must be rejected -> falls back to template
    cfg = llm_providers.ResolvedLLMConfig(
        source="user_byok",
        provider="deepseek",
        base_url="https://api.deepseek.com/v1",
        model_name="deepseek-chat",
        api_key="sk-test",
        temperature=0.2,
    )
    monkeypatch.setattr(
        harness_runtime,
        "chat_tutor_with_llm",
        lambda *_a, **_k: json.dumps(
            {
                "question": "若磁场加倍，带电粒子半径如何变化？",
                "options": [
                    {"id": "a", "label": "减半"},
                    {"id": "a", "label": "不变"},
                    {"id": "b", "label": "加倍"},
                ],
                "correct_id": "a",
                "explanation": "R=mv/(qB)",
            },
            ensure_ascii=False,
        ),
    )
    wq = harness_runtime._build_transfer_quiz("洛伦兹力", "physics", "磁场", cfg=cfg, node_id="n1")
    assert wq["is_fallback_template"] is True

    # 2. String `"false"` for advance_node MUST NOT advance
    monkeypatch.setattr(
        harness_engine,
        "_llm_json_with_raw",
        lambda *_a, **_k: ({"reply_md": "先再想一想。", "advance_node": "false", "next_widget": None}, "", None),
    )
    _md, _nw, _demo, advance, _mode = harness_engine.generate_teacher_next_step(
        cfg,
        topic="导数",
        subject="math",
        prov_name="广东",
        plan={"nodes": [{"id": "n1", "title": "导数定义"}, {"id": "n2", "title": "极值"}], "edges": []},
        current_node={"id": "n1", "title": "导数定义"},
        next_node={"id": "n2", "title": "极值"},
        learner_input="我再想想",
        recent_history=[],
        has_structured_answer=True,
        allow_offline_fallback=False,
    )
    assert advance is False

    # 3. With allow_offline_fallback=False and unconfigured model, prober/plan NEVER return demo_engine
    unconf = llm_providers.ResolvedLLMConfig(
        source="unconfigured", provider="deepseek", base_url="", model_name="", api_key="", temperature=0.3
    )
    _intro, probe_w, pmode = harness_engine.generate_prober_opening(
        unconf, topic="磁场", subject="physics", prov_name="广东", allow_offline_fallback=False
    )
    assert pmode == "unconfigured"
    assert probe_w is None

    plan, _lmd, lwidget, _ldemo, lmode = harness_engine.generate_plan_and_first_lesson(
        unconf,
        topic="磁场",
        subject="physics",
        prov_name="广东",
        probe_summary="未答",
        allow_offline_fallback=False,
    )
    assert lmode == "unconfigured"
    assert lwidget is None
    assert plan["nodes"] == []


def test_router_isolation_submission_recalc_knowledge_graph_snapsolve_and_localization():
    t1_id, h_t1 = _register_user("teacher", "t1")
    _t2_id, h_t2 = _register_user("teacher", "t2")
    s1_id, h_s1 = _register_user("student", "s1")
    _s2_id, h_s2 = _register_user("student", "s2")

    # Teacher 1 creates an UNPUBLISHED draft quiz -> Teacher 2 MUST NOT see its questions or knowledge points
    unique_kp = f"秘密草稿考点_{uuid.uuid4().hex[:6]}"
    r_draft = client.post(
        "/api/quizzes",
        headers=h_t1,
        json={
            "title": "教师1未发布草稿",
            "subject": "math",
            "province_code": "GD",
            "status": "draft",
            "questions": [
                {
                    "q_type": "mcq",
                    "stem": f"秘密草稿题干 {unique_kp}",
                    "options": ["A1", "B1", "C1", "D1"],
                    "answer": "A",
                    "explanation": "保密解析",
                    "knowledge_point": unique_kp,
                    "difficulty": 2,
                    "max_score": 5.0,
                }
            ],
        },
    )
    assert r_draft.status_code == 201
    r_q_t2 = client.get("/api/questions", headers=h_t2, params={"knowledge_point": unique_kp})
    assert r_q_t2.status_code == 200 and r_q_t2.json() == []
    r_kp_t2 = client.get("/api/knowledge-points", headers=h_t2, params={"subject": "math"})
    assert not any(item["knowledge_point"] == unique_kp for item in r_kp_t2.json())

    # Teacher 1 creates 2-question published quiz; Student 1 submits; Teacher 1 deletes Q1 -> submission recalculates!
    r_pub = client.post(
        "/api/quizzes",
        headers=h_t1,
        json={
            "title": "删题重算测试卷",
            "subject": "math",
            "province_code": "GD",
            "status": "published",
            "questions": [
                {
                    "q_type": "mcq",
                    "stem": "第一题：1+1 等于多少？",
                    "options": ["2", "3", "4", "5"],
                    "answer": "A",
                    "knowledge_point": "函数单调性",
                    "max_score": 5.0,
                },
                {
                    "q_type": "mcq",
                    "stem": "第二题：2+2 等于多少？",
                    "options": ["3", "4", "5", "6"],
                    "answer": "B",
                    "knowledge_point": "函数单调性",
                    "max_score": 5.0,
                },
            ],
        },
    )
    assert r_pub.status_code == 201
    pub_id = r_pub.json()["id"]
    qs = client.get(f"/api/quizzes/{pub_id}", headers=h_t1).json()["questions"]
    r_sub = client.post(
        f"/api/quizzes/{pub_id}/submit",
        headers=h_s1,
        json={
            "answers": [
                {"question_id": qs[0]["id"], "student_answer": "A"},  # 5/5
                {"question_id": qs[1]["id"], "student_answer": "A"},  # 0/5
            ]
        },
    )
    assert r_sub.status_code == 201
    sub_id = r_sub.json()["submission_id"]
    assert r_sub.json()["total_score"] == 5.0 and r_sub.json()["max_score"] == 10.0

    # Delete Q1 -> submission must recalculate to 0.0 / 5.0 (NOT stale 5.0 / 10.0)
    assert client.delete(f"/api/quizzes/{pub_id}/questions/{qs[0]['id']}", headers=h_t1).status_code == 200
    detail_after = client.get(f"/api/submissions/{sub_id}", headers=h_t1).json()
    assert detail_after["total_score"] == 0.0
    assert detail_after["max_score"] == 5.0

    # Teacher 1 enrolls Student 1 in classroom; both Student 1 & Student 2 submit a system_ai quiz
    with Session(engine) as db:
        sys_owner = worker_handlers.ensure_system_owner(db)
        cls = Classroom(teacher_id=t1_id, name="高三1班", invite_code=f"C{uuid.uuid4().hex[:5].upper()}")
        db.add(cls)
        db.flush()
        db.add(ClassroomMember(classroom_id=cls.id, student_id=s1_id))
        sys_qz = Quiz(
            teacher_id=sys_owner,
            title="系统内置物理卷",
            subject="physics",
            province_code="ALL",
            status="published",
            source_origin="AI 自适应题池",
        )
        db.add(sys_qz)
        db.flush()
        sys_q = Question(
            quiz_id=sys_qz.id,
            q_type="mcq",
            stem="系统内置物理题：牛顿第一定律揭示了什么？",
            options_json=json.dumps(["惯性", "能量", "电荷", "温度"], ensure_ascii=False),
            answer="A",
            knowledge_point="牛顿定律",
            max_score=5.0,
        )
        db.add(sys_q)
        db.commit()
        sys_qz_id, sys_q_id = sys_qz.id, sys_q.id

    assert client.post(
        f"/api/quizzes/{sys_qz_id}/submit",
        headers=h_s1,
        json={"answers": [{"question_id": sys_q_id, "student_answer": "A"}]},
    ).status_code == 201
    assert client.post(
        f"/api/quizzes/{sys_qz_id}/submit",
        headers=h_s2,
        json={"answers": [{"question_id": sys_q_id, "student_answer": "A"}]},
    ).status_code == 201

    # Teacher 1 sees ONLY enrolled Student 1 on system_ai quiz (NOT 404 and NOT unenrolled Student 2)
    r_sys_subs = client.get(f"/api/submissions/quiz/{sys_qz_id}", headers=h_t1)
    assert r_sys_subs.status_code == 200
    returned_students = [row["student_id"] for row in r_sys_subs.json()]
    assert returned_students == [s1_id]

    # Knowledge graph filtered by subject=math MUST NOT count physics questions
    kg_all = client.get("/api/knowledge-graph", headers=h_s1).json()
    kg_math = client.get("/api/knowledge-graph", headers=h_s1, params={"subject": "math"}).json()
    assert kg_math["summary"]["total_questions"] < kg_all["summary"]["total_questions"]

    # SnapSolve with unconfigured model rejects arbitrary custom text ("1+1=?") with HTTP 428
    r_snap_custom = client.post(
        "/api/copilot/solve-image",
        headers=h_s1,
        json={"subject": "math", "problem_text": "1+1=?"},
    )
    assert r_snap_custom.status_code == 428
    assert "尚未配置大模型" in r_snap_custom.json()["detail"]

    # Localized validation errors (no raw English `math/physics/chemistry` or Python list repr)
    r_tb_bad = client.post(
        "/api/textbooks/upload",
        headers=h_t1,
        data={"title": "非法学科课本", "subject": "biology"},
        files={"file": ("b.txt", ("第一章 细胞\n" + "内容" * 30).encode("utf-8"), "text/plain")},
    )
    assert r_tb_bad.status_code == 400
    assert "math" not in r_tb_bad.json()["detail"]

    r_res_bad = client.post(
        "/api/resources/upload",
        headers=h_t1,
        data={"title": "非法类型资源", "subject": "math", "resource_type": "invalid_type"},
        files={"file": ("r.txt", ("内容" * 30).encode("utf-8"), "text/plain")},
    )
    assert r_res_bad.status_code == 400
    assert "[" not in r_res_bad.json()["detail"]

    # Flashcard sync with empty cluster_label localizes `chemistry` -> `高中化学`
    with Session(engine) as db:
        db.add(
            ExtractedConceptNode(
                user_id=s1_id,
                slug=f"chem-eq-{uuid.uuid4().hex[:6]}",
                subject="chemistry",
                title="勒夏特列原理核心规律",
                statement="",
                cluster_label="",
                mastery_score=0.5,
            )
        )
        db.commit()
    r_sync = client.post("/api/flashcards/sync", headers=h_s1)
    assert r_sync.status_code == 200
    cards_resp = client.get("/api/flashcards/due", headers=h_s1).json()
    cards = cards_resp["all_cards"]
    chem_cards = [c for c in cards if "勒夏特列" in c["front_md"]]
    assert chem_cards and "chemistry" not in chem_cards[0]["hint_md"] and "化学" in chem_cards[0]["back_md"]


def test_textbook_analyze_merges_partial_llm_json_and_stream_empty_emits_error(monkeypatch):
    uid, h_u = _register_user("student", "tb")
    r_tb = client.post(
        "/api/textbooks/import-text",
        headers=h_u,
        json={
            "title": "测试物理讲义",
            "subject": "physics",
            "province_code": "GD",
            "content_text": "第一章 牛顿定律\n" + "力是改变物体运动状态的原因，F=ma。" * 20,
        },
    )
    assert r_tb.status_code == 201
    tb_id = r_tb.json()["id"]

    with Session(engine) as db:
        db.add(
            UserLLMConfig(
                user_id=uid,
                provider="deepseek",
                base_url="https://api.deepseek.com/v1",
                model_name="deepseek-chat",
                api_key="sk-fake",
                temperature=0.2,
            )
        )
        db.commit()

    # Partial LLM JSON containing ONLY `overview` must NOT overwrite complete local schema
    partial_client = SimpleNamespace(
        chat=SimpleNamespace(
            completions=SimpleNamespace(
                create=lambda **_k: SimpleNamespace(
                    choices=[SimpleNamespace(message=SimpleNamespace(content='{"overview":"简略概览"}'))]
                )
            )
        )
    )
    monkeypatch.setattr(textbooks_router, "create_openai_client", lambda *_a, **_k: partial_client)
    r_an = client.post(f"/api/textbooks/{tb_id}/analyze", headers=h_u)
    assert r_an.status_code == 200
    body = r_an.json()
    for required_key in ("overview", "difficulty_profile", "core_formulas", "study_roadmap", "chapter_weights", "exam_strategy"):
        assert required_key in body and body[required_key]

    # Empty stream response must emit SSE `error` event instead of closing silently
    empty_stream_client = SimpleNamespace(
        chat=SimpleNamespace(
            completions=SimpleNamespace(
                create=lambda **_k: iter([SimpleNamespace(choices=[SimpleNamespace(delta=SimpleNamespace(content="   "))])])
            )
        )
    )
    monkeypatch.setattr(textbooks_router, "create_openai_client", lambda *_a, **_k: empty_stream_client)
    r_st = client.post(
        f"/api/textbooks/{tb_id}/explain-stream",
        headers=h_u,
        json={"chapter_index": 0},
    )
    assert r_st.status_code == 200
    assert '"error"' in r_st.text
