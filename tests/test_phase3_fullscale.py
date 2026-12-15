import sys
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
from app.main import app
from app.services.importers import CSV_TEMPLATE, MARKDOWN_TEMPLATE
from app.worker_handlers import process_next_task
from init_db import seed_all


@pytest.fixture()
def env(tmp_path):
    db_url = f"sqlite:///{(tmp_path / 'phase3_test.db').as_posix()}"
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


def test_nationwide_32_provinces_30_chapters_and_rich_seed(env):
    client, _ = env

    provs = client.get("/api/provinces").json()
    assert len(provs) == 32
    regions = {p["exam_region"] for p in provs}
    assert {"全国通用", "新课标 I 卷", "新课标 II 卷", "自主命题"} == regions

    r_reg = client.get("/api/provinces?exam_region=自主命题").json()
    assert {p["code"] for p in r_reg} == {"BJ", "SH", "TJ"}

    chapters = client.get("/api/curriculum/chapters", headers={"X-User-Id": "student_a"}).json()
    assert len(chapters) == 30

    overview = client.get("/api/curriculum/overview", headers={"X-User-Id": "student_a"}).json()
    assert overview["total_chapters"] == 30
    assert overview["total_published_quizzes"] == 12
    assert overview["total_pool_questions"] == 60
    assert overview["total_resources"] >= 24
    assert len(overview["daily_plan"]) == 3
    assert overview["countdown"]["days_left"] >= 0


def test_open_directory_and_url_fetch_with_ssrf_guard(env):
    client, _ = env

    open_dir = client.get("/api/resources/open-directory", headers={"X-User-Id": "student_a"}).json()
    assert len(open_dir) >= 12
    assert any("smartedu.cn" in item["source_url"] for item in open_dir)

    # SSRF guard blocks localhost
    r_ssrf = client.post(
        "/api/resources/fetch-url",
        headers={"X-User-Id": "teacher_1"},
        json={"url": "http://127.0.0.1:8000/api/health", "subject": "math", "province_code": "GD"},
    )
    assert r_ssrf.status_code == 400

    # Mocked public webpage fetch
    with patch(
        "app.routers.resources.fetch_url_article",
        return_value=("高中数学圆锥曲线焦点三角形结论", "椭圆焦点三角形周长为 2a+2c，面积可用 S = b^2 tan(theta/2) 快速求解。"),
    ):
        r_ok = client.post(
            "/api/resources/fetch-url",
            headers={"X-User-Id": "teacher_1"},
            json={
                "url": "https://example.edu.cn/conic-notes",
                "subject": "math",
                "province_code": "JS",
                "knowledge_tags": ["椭圆与双曲线"],
            },
        )
        assert r_ok.status_code == 201
        assert r_ok.json()["source_origin"] == "公开网页一键抓取"
        assert "焦点三角形" in r_ok.json()["extracted_text"]


def test_bulk_quiz_import_csv_and_markdown_and_ai_guide(env):
    client, eng = env

    # Templates downloadable
    t_csv = client.get("/api/quizzes/import-template?format=csv")
    assert t_csv.status_code == 200 and "q_type,stem" in t_csv.content.decode("utf-8-sig")
    t_md = client.get("/api/quizzes/import-template?format=markdown")
    assert t_md.status_code == 200 and "【答案】" in t_md.text

    # Bulk CSV import
    r_csv = client.post(
        "/api/quizzes/import-bulk",
        headers={"X-User-Id": "teacher_1"},
        json={
            "title": "批量 CSV 导入测试卷",
            "subject": "math",
            "province_code": "GD",
            "format": "csv",
            "content": CSV_TEMPLATE,
            "publish_immediately": True,
        },
    )
    assert r_csv.status_code == 201
    assert r_csv.json()["question_count"] == 2
    assert r_csv.json()["status"] == "published"

    # Bulk Markdown import
    r_md = client.post(
        "/api/quizzes/import-bulk",
        headers={"X-User-Id": "teacher_1"},
        json={
            "title": "批量 Markdown 导入测试卷",
            "subject": "physics",
            "province_code": "ZJ",
            "format": "markdown",
            "content": MARKDOWN_TEMPLATE,
        },
    )
    assert r_md.status_code == 201
    assert r_md.json()["question_count"] == 2

    # Zero-material AI study guide async task
    client.put(
        "/api/llm/config",
        headers={"X-User-Id": "teacher_1"},
        json={"provider": "deepseek", "model_name": "deepseek-chat", "api_key": "sk-mock-guide-1234"},
    )
    chapters = client.get("/api/curriculum/chapters?subject=physics", headers={"X-User-Id": "teacher_1"}).json()
    ch_id = chapters[0]["id"]
    r_g = client.post(
        "/api/resources/ai-generate-guide",
        headers={"X-User-Id": "teacher_1"},
        json={"subject": "physics", "province_code": "ZJ", "chapter_id": ch_id},
    )
    assert r_g.status_code == 202
    tid = r_g.json()["task_id"]

    with patch("app.worker_handlers.generate_markdown_with_llm", return_value="# 浙江物理专题讲义\n核心公式 $F=ma$。"):
        with Session(eng) as s:
            done = process_next_task(s)
            assert done is not None and done.status == "succeeded"

    polled = client.get(f"/api/tasks/{tid}", headers={"X-User-Id": "teacher_1"}).json()
    assert polled["status"] == "succeeded"
    assert polled["result"]["resource_id"] > 0


def test_single_question_ai_tutor_and_student_isolation(env):
    client, _ = env

    # Setup BYOK key for student_a
    client.put(
        "/api/llm/config",
        headers={"X-User-Id": "student_a"},
        json={"provider": "deepseek", "model_name": "deepseek-chat", "api_key": "sk-mock-tutor-9999"},
    )
    qs = client.get("/api/questions?subject=math", headers={"X-User-Id": "student_a"}).json()
    qid = qs[0]["id"]

    with patch("app.routers.tutor.chat_tutor_with_llm", return_value="第一步先求导 $f'(x)=e^x-2$，再令导数为零求驻点。"):
        r_ask = client.post(
            "/api/tutor/ask",
            headers={"X-User-Id": "student_a"},
            json={"question_id": qid, "message": "第一步为什么这样求导？", "student_wrong_answer": "B"},
        )
        assert r_ask.status_code == 200
        assert "f'(x)" in r_ask.json()["content"]

    # student_a sees 2 messages (user + assistant); student_b sees 0 (strict isolation!)
    hist_a = client.get(f"/api/tutor/history/{qid}", headers={"X-User-Id": "student_a"}).json()
    assert len(hist_a) == 2
    hist_b = client.get(f"/api/tutor/history/{qid}", headers={"X-User-Id": "student_b"}).json()
    assert len(hist_b) == 0

    r_clr = client.delete(f"/api/tutor/history/{qid}", headers={"X-User-Id": "student_a"})
    assert r_clr.status_code == 200 and r_clr.json()["cleared"] == 2

    # Draft quiz question must be rejected (403) on /api/tutor/ask
    r_draft = client.post(
        "/api/quizzes",
        headers={"X-User-Id": "teacher_1"},
        json={
            "title": "未发布草稿测试卷",
            "subject": "math",
            "province_code": "ALL",
            "status": "draft",
            "questions": [
                {
                    "q_type": "mcq",
                    "stem": "草稿测试题：求 $1+1$ 的值。",
                    "options": ["A. 1", "B. 2", "C. 3", "D. 4"],
                    "answer": "B",
                    "explanation": "基础加法。",
                    "knowledge_point": "集合",
                    "difficulty": 1,
                    "max_score": 5,
                }
            ],
        },
    )
    assert r_draft.status_code == 201
    draft_quiz_id = r_draft.json()["id"]
    draft_detail = client.get(f"/api/quizzes/{draft_quiz_id}", headers={"X-User-Id": "teacher_1"}).json()
    draft_qid = draft_detail["questions"][0]["id"]
    r_blocked = client.post(
        "/api/tutor/ask",
        headers={"X-User-Id": "student_a"},
        json={"question_id": draft_qid, "message": "告诉我答案"},
    )
    assert r_blocked.status_code == 403
