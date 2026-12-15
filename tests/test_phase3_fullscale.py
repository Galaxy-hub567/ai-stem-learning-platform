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
    assert overview["total_published_quizzes"] == 30
    assert overview["total_pool_questions"] == 150
    assert overview["total_resources"] >= 44
    assert len(overview["daily_plan"]) == 3
    assert overview["countdown"]["days_left"] >= 0
    # Zero empty chapters across all 30 Math/Physics/Chemistry chapters!
    assert all(ch["question_count"] >= 5 for ch in overview["chapters"])
    assert all(ch["resource_count"] >= 1 for ch in overview["chapters"])
    assert all(ch["handbook_resource_id"] is not None for ch in overview["chapters"])

    # Interactive Knowledge Graph API
    kg = client.get("/api/knowledge-graph", headers={"X-User-Id": "student_a"}).json()
    assert kg["summary"]["total_chapters"] == 30
    assert kg["summary"]["covered_chapters"] == 30
    assert kg["summary"]["total_handbooks"] == 30
    assert len(kg["nodes"]) > 100 and len(kg["links"]) > 100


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


def test_notion_notes_and_global_copilot_and_snap_solve(env):
    client, _ = env

    # 1. Notion-style personal study notes CRUD & strict isolation
    starter = client.get("/api/notes", headers={"X-User-Id": "student_a"}).json()
    assert len(starter) >= 2
    assert client.get("/api/notes", headers={"X-User-Id": "student_b"}).json() == []

    r_create = client.post(
        "/api/notes",
        headers={"X-User-Id": "student_b"},
        json={
            "title": "浙江物理动力学错题复盘",
            "subject": "physics",
            "content_md": "# 板块模型\n临界加速度 $a_m = \\mu g$。",
            "tags": ["板块模型", "牛顿第二定律"],
            "pinned": True,
        },
    )
    assert r_create.status_code == 201
    nid = r_create.json()["id"]
    assert client.put(f"/api/notes/{nid}", headers={"X-User-Id": "student_a"}, json={"title": "越权修改"}).status_code == 404
    r_upd = client.put(f"/api/notes/{nid}", headers={"X-User-Id": "student_b"}, json={"title": "板块模型终极复盘"})
    assert r_upd.status_code == 200 and r_upd.json()["title"] == "板块模型终极复盘"

    # AI Note Assist works seamlessly in Demo Engine when no BYOK key configured
    r_assist = client.post(
        "/api/notes/ai-assist",
        headers={"X-User-Id": "student_b"},
        json={"title": "板块模型", "subject": "physics", "content_md": "临界加速度公式复习要点", "action": "expand_formulas"},
    )
    assert r_assist.status_code == 200 and r_assist.json()["mode"] == "demo_engine"
    assert client.delete(f"/api/notes/{nid}", headers={"X-User-Id": "student_b"}).status_code == 200

    # 2. Global AI Copilot (Demo Engine + user isolation)
    r_chat = client.post(
        "/api/copilot/chat",
        headers={"X-User-Id": "student_c"},
        json={"message": "请帮我推导圆锥曲线焦点三角形面积公式", "page_context": "/provinces", "subject": "math"},
    )
    assert r_chat.status_code == 200
    assert r_chat.json()["mode"] == "demo_engine"
    assert "b^2" in r_chat.json()["content"]
    assert len(client.get("/api/copilot/history", headers={"X-User-Id": "student_c"}).json()) == 2
    assert len(client.get("/api/copilot/history", headers={"X-User-Id": "student_b"}).json()) == 0
    assert client.delete("/api/copilot/history", headers={"X-User-Id": "student_c"}).json()["cleared"] == 2

    # 3. Multimodal Snap & Solve (Demo Engine fallback)
    r_solve = client.post(
        "/api/copilot/solve-image",
        headers={"X-User-Id": "student_c"},
        json={"subject": "chemistry", "problem_text": "求 2SO2 + O2 <=> 2SO3 化学平衡常数 K"},
    )
    assert r_solve.status_code == 200
    data = r_solve.json()
    assert data["mode"] == "demo_engine"
    assert len(data["steps"]) >= 3 and data["recommended_chapter_id"] is not None
