import json
import sys
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from pathlib import Path
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session

PROJECT_ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = PROJECT_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.database import _build_engine, get_session
from app.llm.validator import GeneratedQuestion, RubricStep, ShortAnswerGradeResult, StepScoreItem
from app.main import app
from app.models import AsyncTask, utc_now
from app.worker_handlers import process_next_task, recover_interrupted_tasks
from init_db import seed_all


@pytest.fixture()
def env(tmp_path):
    db_url = f"sqlite:///{(tmp_path / 'phase2_test.db').as_posix()}"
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


def test_async_quiz_generation_and_worker_lifecycle(env):
    client, eng = env

    # Teacher saves BYOK key
    client.put(
        "/api/llm/config",
        headers={"X-User-Id": "teacher_1"},
        json={"provider": "deepseek", "model_name": "deepseek-chat", "api_key": "sk-mock-12345678"},
    )

    # Enqueue async quiz generation -> HTTP 202 + task_id
    r_gen = client.post(
        "/api/quizzes/generate",
        headers={"X-User-Id": "teacher_1"},
        json={
            "title": "浙江物理动力学 AI 生成卷",
            "subject": "physics",
            "province_code": "ZJ",
            "topic_text": "牛顿第二定律指出合外力等于质量与加速度乘积，轻弹簧弹力不可突变。",
            "mcq_count": 1,
            "short_count": 1,
            "difficulty": 2,
        },
    )
    assert r_gen.status_code == 202
    task_id = r_gen.json()["task_id"]

    # Student cannot peek at teacher's task -> 403
    assert client.get(f"/api/tasks/{task_id}", headers={"X-User-Id": "student_a"}).status_code == 403

    # Mock LLM output and process via worker handler
    mock_qs = [
        GeneratedQuestion(
            q_type="mcq",
            stem="轻弹簧连接物块瞬间剪断细绳，弹簧弹力如何变化？",
            options=["立即变为零", "大小方向不变", "反向加倍", "减半"],
            answer="B",
            explanation="轻弹簧形变量不能突变，故瞬时弹力不变。",
            knowledge_point="牛顿第二定律",
            difficulty=2,
            max_score=5.0,
        ),
        GeneratedQuestion(
            q_type="short",
            stem="质量 2kg 物块受水平恒力 10N 在光滑水平面静止出发，求 2s 末速度。",
            answer="加速度 $a=5\\text{m/s}^2$，2s 末速度 $v=10\\text{m/s}$。",
            rubric=[
                RubricStep(step="列牛顿第二定律 $F=ma$ 求得 $a=5\\text{m/s}^2$", points=5),
                RubricStep(step="由 $v=at$ 求得 $v=10\\text{m/s}$", points=5),
            ],
            explanation="直接应用牛顿第二定律与匀变速公式。",
            knowledge_point="牛顿第二定律",
            difficulty=1,
            max_score=10.0,
        ),
    ]

    with patch("app.worker_handlers.generate_questions_with_llm", return_value=mock_qs):
        with Session(eng) as s:
            done = process_next_task(s)
            assert done is not None
            assert done.status == "succeeded"

    # Poll task status
    r_poll = client.get(f"/api/tasks/{task_id}", headers={"X-User-Id": "teacher_1"})
    assert r_poll.status_code == 200
    assert r_poll.json()["status"] == "succeeded"
    quiz_id = r_poll.json()["result"]["quiz_id"]

    # Draft quiz not visible to student until published
    assert client.get(f"/api/quizzes/{quiz_id}", headers={"X-User-Id": "student_a"}).status_code == 403

    # Teacher edits and publishes quiz
    r_pub = client.put(
        f"/api/quizzes/{quiz_id}",
        headers={"X-User-Id": "teacher_1"},
        json={"status": "published"},
    )
    assert r_pub.status_code == 200

    # Student fetches published quiz: answer & explanation MUST be stripped!
    r_stu = client.get(f"/api/quizzes/{quiz_id}", headers={"X-User-Id": "student_a"})
    assert r_stu.status_code == 200
    for q in r_stu.json()["questions"]:
        assert "answer" not in q
        assert "explanation" not in q


def test_prompt_export_and_external_json_import(env):
    client, _ = env

    r_p = client.post(
        "/api/quizzes/build-prompt",
        headers={"X-User-Id": "teacher_1"},
        json={
            "subject": "chemistry",
            "province_code": "SD",
            "topic_text": "化学平衡常数 K 只与温度有关，升高温度平衡向吸热方向移动。",
            "mcq_count": 1,
            "short_count": 0,
        },
    )
    assert r_p.status_code == 200
    assert "山东省" in r_p.json()["combined_prompt"]

    raw_json = r"""{"questions": [{"q_type": "mcq", "stem": "反应 $\Delta H > 0$ 升温后平衡如何移动？", "options": ["正向", "逆向", "不动", "无法判断"], "answer": "A", "explanation": "升温向吸热方向即正向移动。", "knowledge_point": "化学平衡", "difficulty": 1, "max_score": 5}]}"""
    r_imp = client.post(
        "/api/quizzes/import-json",
        headers={"X-User-Id": "teacher_1"},
        json={
            "title": "外部网页模型导入化学卷",
            "subject": "chemistry",
            "province_code": "SD",
            "raw_json_text": raw_json,
        },
    )
    assert r_imp.status_code == 201
    assert r_imp.json()["question_count"] == 1


def test_submission_short_grading_override_wrong_remediation_and_reports(env):
    client, eng = env

    # Fetch seeded published Guangdong math derivative demo quiz (and verify all 3 STEM subjects seeded!)
    quizzes = client.get("/api/quizzes", headers={"X-User-Id": "student_a"}).json()
    subjects = {q["subject"] for q in quizzes}
    assert {"math", "physics", "chemistry"}.issubset(subjects)
    demo_quiz = next(q for q in quizzes if "导数与单调性示范测验" in q["title"])
    qz_detail = client.get(f"/api/quizzes/{demo_quiz['id']}", headers={"X-User-Id": "student_a"}).json()
    qs = qz_detail["questions"]
    mcq_qs = [q for q in qs if q["q_type"] == "mcq"]
    short_q = [q for q in qs if q["q_type"] == "short"][0]

    # student_a gets MCQ 1 right (A), MCQ 2 wrong (A instead of B), MCQ 3 right (B), MCQ 4 right (A), and answers short_q
    r_sub = client.post(
        f"/api/quizzes/{demo_quiz['id']}/submit",
        headers={"X-User-Id": "student_a"},
        json={
            "answers": [
                {"question_id": mcq_qs[0]["id"], "student_answer": "A"},
                {"question_id": mcq_qs[1]["id"], "student_answer": "A"},
                {"question_id": mcq_qs[2]["id"], "student_answer": "B"},
                {"question_id": mcq_qs[3]["id"], "student_answer": "A"},
                {"question_id": short_q["id"], "student_answer": "定义域 x>0，求导得 1/x - a，a<=0 递增，a>0 先增后减。"},
            ]
        },
    )
    assert r_sub.status_code == 201
    sub_data = r_sub.json()
    assert sub_data["status"] == "pending_short_grading"
    assert sub_data["grading_task_id"] is not None
    sub_id = sub_data["submission_id"]

    # Process short-answer grading task via worker with mocked rubric grade
    mock_grade = ShortAnswerGradeResult(
        total_score=8.0,
        step_breakdown=[
            StepScoreItem(step="定义域与求导", awarded=3.0, max_points=3.0, comment="准确"),
            StepScoreItem(step="讨论 a<=0", awarded=3.0, max_points=3.0, comment="正确"),
            StepScoreItem(step="讨论 a>0 区间", awarded=2.0, max_points=4.0, comment="未写出分界点 1/a"),
        ],
        feedback="思路清晰，建议补充临界点 1/a 的精确区间表达。",
    )
    with patch("app.worker_handlers.grade_short_answer_with_llm", return_value=mock_grade):
        with Session(eng) as s:
            done = process_next_task(s)
            assert done is not None and done.status == "succeeded"

    # Verify updated total score: 5 + 0 + 5 + 5 + 8 = 23 / 30
    detail_after = client.get(f"/api/submissions/{sub_id}", headers={"X-User-Id": "student_a"}).json()
    assert detail_after["status"] == "graded"
    assert detail_after["total_score"] == 23.0

    # Teacher overrides short-answer score to 9.5 -> new total = 24.5
    short_ans_id = [a["answer_id"] for a in detail_after["answers"] if a["q_type"] == "short"][0]
    r_ov = client.put(
        f"/api/answers/{short_ans_id}/override",
        headers={"X-User-Id": "teacher_1"},
        json={"override_score": 9.5, "teacher_comment": "步骤完整，酌情加分"},
    )
    assert r_ov.status_code == 200
    assert r_ov.json()["new_total_score"] == 24.5

    # Check wrong book + recommended resources
    r_wq = client.get("/api/wrong-questions/my", headers={"X-User-Id": "student_a"})
    assert r_wq.status_code == 200
    assert r_wq.json()["total"] == 1
    wrong_id = r_wq.json()["items"][0]["wrong_id"]

    # Trigger remediation async task -> worker creates variant quiz -> answering right masters original wrong question!
    r_rem = client.post(
        "/api/wrong-questions/remediate",
        headers={"X-User-Id": "student_a"},
        json={"wrong_question_ids": [wrong_id]},
    )
    assert r_rem.status_code == 202

    mock_variant = [
        GeneratedQuestion(
            q_type="mcq",
            stem="变式题：关于 $f(x)=x^3$ 在 $x=0$ 处的导数与极值，正确的是？",
            options=["导数为0且有极大值", "导数为0但无极值", "导数不为0", "有极小值"],
            answer="B",
            explanation="两侧导数均非负，故无极值。",
            knowledge_point="极值与最值",
            difficulty=2,
            max_score=5.0,
        )
    ]
    with patch("app.worker_handlers.generate_questions_with_llm", return_value=mock_variant):
        with Session(eng) as s:
            done = process_next_task(s)
            assert done is not None and done.status == "succeeded"
            rem_quiz_id = json.loads(done.result_json)["quiz_id"]

    rem_detail = client.get(f"/api/quizzes/{rem_quiz_id}", headers={"X-User-Id": "student_a"}).json()
    rem_qid = rem_detail["questions"][0]["id"]
    client.post(
        f"/api/quizzes/{rem_quiz_id}/submit",
        headers={"X-User-Id": "student_a"},
        json={"mode": "remediation", "answers": [{"question_id": rem_qid, "student_answer": "B"}]},
    )
    # Original wrong question is now automatically mastered!
    r_wq2 = client.get("/api/wrong-questions/my?mastered=true", headers={"X-User-Id": "student_a"})
    assert r_wq2.json()["total"] == 1

    # Check student stats, markdown report, HTML report, teacher stats, and CSV export
    st = client.get("/api/stats/student", headers={"X-User-Id": "student_a"}).json()
    assert st["total_submissions"] == 2
    assert len(st["knowledge_radar"]) >= 2

    md = client.get("/api/reports/student?format=markdown", headers={"X-User-Id": "student_a"})
    assert md.status_code == 200 and "个人学习诊断报告" in md.text

    ht = client.get("/api/reports/student?format=html", headers={"X-User-Id": "student_a"})
    assert ht.status_code == 200 and "window.print()" in ht.text

    ts = client.get("/api/stats/teacher", headers={"X-User-Id": "teacher_1"}).json()
    assert ts["published_quizzes"] >= 1

    csv_resp = client.get("/api/reports/class-csv", headers={"X-User-Id": "teacher_1"})
    assert csv_resp.status_code == 200
    assert "林同学" in csv_resp.content.decode("utf-8-sig")


def test_adaptive_difficulty_progression(env):
    client, _ = env
    r_start = client.post(
        "/api/adaptive/start",
        headers={"X-User-Id": "student_b"},
        json={"subject": "math", "province_code": "GD", "initial_difficulty": 2},
    )
    assert r_start.status_code == 200
    q1 = r_start.json()["question"]
    assert q1["difficulty"] == 2

    # Answer q1 correctly (B) -> target difficulty rises to 3
    r_next = client.post(
        "/api/adaptive/answer",
        headers={"X-User-Id": "student_b"},
        json={
            "subject": "math",
            "province_code": "GD",
            "question_id": q1["id"],
            "student_answer": "B",
            "current_difficulty": 2,
            "answered_question_ids": [],
            "trajectory": [2],
        },
    )
    assert r_next.status_code == 200
    assert r_next.json()["graded"]["is_correct"] is True
    assert r_next.json()["target_next_difficulty"] == 3
    assert r_next.json()["next_question"]["difficulty"] == 3
    assert r_next.json()["trajectory"] == [2, 3]


def test_worker_crash_recovery_and_three_user_concurrency(env):
    client, eng = env

    # 1. Only an expired lease is evidence of a crash. A newly started legacy
    # task without an explicit lease still has its grace period.
    with Session(eng) as s:
        now = utc_now()
        for task_id, expiry in (("crashed-1", now - timedelta(seconds=1)), ("active-1", now + timedelta(seconds=60))):
            s.add(AsyncTask(
                id=task_id, user_id="teacher_1", task_type="generate_quiz", status="running",
                started_at=now - timedelta(minutes=5), lease_expires_at=expiry,
            ))
        s.add(AsyncTask(id="legacy-1", user_id="teacher_1", task_type="generate_quiz", status="running", started_at=now))
        s.add(AsyncTask(id="still-queued-1", user_id="teacher_1", task_type="generate_quiz", status="queued"))
        s.commit()

        recovered = recover_interrupted_tasks(s, now=now)
        assert recovered == 1
        assert s.get(AsyncTask, "crashed-1").status == "failed"
        assert "中断" in (s.get(AsyncTask, "crashed-1").error_msg or "")
        assert s.get(AsyncTask, "active-1").status == "running"
        assert s.get(AsyncTask, "legacy-1").status == "running"
        assert s.get(AsyncTask, "still-queued-1").status == "queued"
        assert recover_interrupted_tasks(s, now=now) == 0

    # 2. Three-student concurrent quiz submission & strict isolation test
    quizzes = client.get("/api/quizzes", headers={"X-User-Id": "student_a"}).json()
    demo_quiz = next(q for q in quizzes if "导数与单调性示范测验" in q["title"])
    qs = client.get(f"/api/quizzes/{demo_quiz['id']}", headers={"X-User-Id": "student_a"}).json()["questions"]
    mcqs = [q for q in qs if q["q_type"] == "mcq"]

    # Give each of the 3 students a distinct answer pattern -> distinct expected MCQ score!
    plans = [
        ("student_a", ["A", "B", "B"], 15.0),  # 3/3 right = 15
        ("student_b", ["A", "C", "C"], 5.0),   # 1/3 right = 5
        ("student_c", ["D", "D", "D"], 0.0),   # 0/3 right = 0
    ]

    def _submit_one(student_id: str, picks: list[str]):
        resp = client.post(
            f"/api/quizzes/{demo_quiz['id']}/submit",
            headers={"X-User-Id": student_id},
            json={
                "answers": [
                    {"question_id": mcqs[i]["id"], "student_answer": picks[i]}
                    for i in range(3)
                ]
            },
        )
        return student_id, resp.status_code, resp.json()

    with ThreadPoolExecutor(max_workers=3) as pool:
        results = list(pool.map(lambda p: _submit_one(p[0], p[1]), plans))

    expected_map = {sid: score for sid, _, score in plans}
    for sid, code, body in results:
        assert code == 201
        assert body["student_id"] == sid
        assert body["total_score"] == expected_map[sid]

    # Verify strict data isolation: each student sees ONLY their own 1 submission & exact score
    for sid, _, exp_score in plans:
        hist = client.get("/api/submissions/my", headers={"X-User-Id": sid}).json()
        assert len(hist) == 1
        assert hist[0]["total_score"] == exp_score


def test_adaptive_topup_knowledge_bank_and_resource_download(env):
    client, eng = env

    # 1. Knowledge points aggregation & question search (teacher vs student view)
    r_kp = client.get("/api/knowledge-points?subject=math", headers={"X-User-Id": "student_a"})
    assert r_kp.status_code == 200
    kp_names = {item["knowledge_point"] for item in r_kp.json()}
    assert {"导数", "极值与最值", "含参讨论"}.issubset(kp_names)

    r_q_teacher = client.get(
        "/api/questions?subject=math&knowledge_point=导数",
        headers={"X-User-Id": "teacher_1"},
    )
    assert r_q_teacher.status_code == 200
    assert len(r_q_teacher.json()) >= 1
    assert "answer" in r_q_teacher.json()[0]

    r_q_student = client.get(
        "/api/questions?subject=math&knowledge_point=导数",
        headers={"X-User-Id": "student_a"},
    )
    assert r_q_student.status_code == 200
    assert len(r_q_student.json()) >= 1
    assert "answer" not in r_q_student.json()[0]
    assert "explanation" not in r_q_student.json()[0]

    # 2. Adaptive top-up async task -> publishes fresh Level 3 questions into adaptive pool
    r_top = client.post(
        "/api/adaptive/topup",
        headers={"X-User-Id": "student_b"},
        json={"subject": "physics", "province_code": "ZJ", "target_difficulty": 3, "count": 2},
    )
    assert r_top.status_code == 202
    top_task_id = r_top.json()["task_id"]

    mock_topup_qs = [
        GeneratedQuestion(
            q_type="mcq",
            stem="浙江补题 1：斜面滑块临界问题求最小动摩擦因数。",
            options=["0.2", "0.4", "0.5", "0.8"],
            answer="C",
            explanation="由受力平衡 $\\mu = \\tan\\theta$ 得 0.5。",
            knowledge_point="板块模型",
            difficulty=3,
            max_score=5.0,
        ),
        GeneratedQuestion(
            q_type="mcq",
            stem="浙江补题 2：传送带加速与共速位移比计算。",
            options=["1:1", "1:2", "2:1", "1:3"],
            answer="B",
            explanation="由 $v-t$ 图像面积可知相对位移等于滑块位移。",
            knowledge_point="板块模型",
            difficulty=3,
            max_score=5.0,
        ),
    ]
    with patch("app.worker_handlers.generate_questions_with_llm", return_value=mock_topup_qs):
        with Session(eng) as s:
            done = process_next_task(s)
            assert done is not None and done.status == "succeeded"

    r_poll = client.get(f"/api/tasks/{top_task_id}", headers={"X-User-Id": "student_b"})
    assert r_poll.status_code == 200
    assert r_poll.json()["result"]["added_count"] == 2

    # 3. Resource original file upload + safe download (and 404 on link resource)
    raw_content = "# 2026 高考化学电化学压轴真题汇编\n原电池正极发生还原反应，电解池阳极发生氧化反应。".encode("utf-8")
    r_up = client.post(
        "/api/resources/upload",
        headers={"X-User-Id": "teacher_1"},
        data={
            "title": "2026 电化学压轴汇编",
            "resource_type": "exam_paper",
            "subject": "chemistry",
            "province_code": "GD",
            "knowledge_tags": "电化学",
        },
        files={"file": ("chem_electro_2026.md", raw_content, "text/markdown")},
    )
    assert r_up.status_code == 201
    res_id = r_up.json()["id"]

    r_dl = client.get(f"/api/resources/{res_id}/download", headers={"X-User-Id": "student_a"})
    assert r_dl.status_code == 200
    assert r_dl.content == raw_content

    # Cleanup uploaded file
    client.delete(f"/api/resources/{res_id}", headers={"X-User-Id": "teacher_1"})

    # External video link has no physical file -> 404
    links = client.get("/api/resources?resource_type=video", headers={"X-User-Id": "student_a"}).json()
    assert len(links) >= 1
    r_no_file = client.get(f"/api/resources/{links[0]['id']}/download", headers={"X-User-Id": "student_a"})
    assert r_no_file.status_code == 404
