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
from app.llm.validator import validate_generated_questions
from app.main import app
from init_db import seed_all


@pytest.fixture()
def client(tmp_path):
    test_db_url = f"sqlite:///{(tmp_path / 'test_app.db').as_posix()}"
    test_engine = _build_engine(test_db_url)
    seed_all(test_engine)

    def _override_session():
        with Session(test_engine) as session:
            yield session

    app.dependency_overrides[get_session] = _override_session
    with TestClient(app) as tc:
        yield tc
    app.dependency_overrides.clear()
    test_engine.dispose()


def test_health_and_provinces(client: TestClient):
    r = client.get("/api/health")
    assert r.status_code == 200
    assert r.json()["status"] == "ok"

    r_prov = client.get("/api/provinces")
    assert r_prov.status_code == 200
    codes = {p["code"] for p in r_prov.json()}
    assert {"ALL", "GD", "ZJ", "JS", "SD", "BJ", "SH"}.issubset(codes)


def test_users_and_profile_switch(client: TestClient):
    r = client.get("/api/users")
    assert r.status_code == 200
    ids = {u["id"] for u in r.json()}
    assert {"teacher_1", "student_a", "student_b", "student_c"}.issubset(ids)

    # Missing header -> 401
    assert client.get("/api/users/me").status_code == 401

    # Switch student_a province to JS
    r_upd = client.patch(
        "/api/users/me/profile",
        headers={"X-User-Id": "student_a"},
        json={"province_code": "JS", "grade": "高三"},
    )
    assert r_upd.status_code == 200
    assert r_upd.json()["province_code"] == "JS"


def test_byok_llm_config_masking_and_isolation(client: TestClient):
    r_p = client.get("/api/llm/providers")
    assert r_p.status_code == 200
    pids = {p["id"] for p in r_p.json()}
    assert {"chatgpt_oauth", "codex_cli", "openai", "deepseek", "qwen", "zhipu", "gemini", "ollama", "custom"} == pids

    # Save Gemini BYOK for teacher_1
    r_put = client.put(
        "/api/llm/config",
        headers={"X-User-Id": "teacher_1"},
        json={
            "provider": "gemini",
            "model_name": "gemini-2.5-flash",
            "api_key": "AIzaSyTestSecretKey9876",
            "temperature": 0.2,
        },
    )
    assert r_put.status_code == 200
    body = r_put.json()
    assert body["source"] == "user_byok"
    assert body["provider"] == "gemini"
    assert body["masked_api_key"] == "AIza****9876"
    assert "SecretKey" not in body["masked_api_key"]

    # Ensure isolation: student_a does NOT inherit teacher_1's BYOK key
    r_other = client.get("/api/llm/config", headers={"X-User-Id": "student_a"})
    assert r_other.status_code == 200
    assert r_other.json()["source"] != "user_byok"

    # Delete BYOK
    r_del = client.delete("/api/llm/config", headers={"X-User-Id": "teacher_1"})
    assert r_del.status_code == 200


def test_unified_resources_crud_and_role_guard(client: TestClient):
    # Seeded resources exist
    r_list = client.get("/api/resources?province_code=GD&subject=math", headers={"X-User-Id": "student_a"})
    assert r_list.status_code == 200
    assert len(r_list.json()) >= 2  # GD lecture + ALL video

    # Student cannot create link -> 403
    r_forbid = client.post(
        "/api/resources/link",
        headers={"X-User-Id": "student_a"},
        json={
            "title": "非法学生提交",
            "resource_type": "blog",
            "subject": "math",
            "province_code": "GD",
            "source_url": "https://example.com/post",
        },
    )
    assert r_forbid.status_code == 403

    # Teacher uploads a markdown past-exam file
    sample_md = "# 2025 广东高三模拟物理卷\n1. 质量为 m 的物块在倾角为 30 度的光滑斜面上由静止下滑，求加速度大小。"
    r_up = client.post(
        "/api/resources/upload",
        headers={"X-User-Id": "teacher_1"},
        data={
            "title": "2025 广东物理一模精选",
            "resource_type": "exam_paper",
            "subject": "physics",
            "province_code": "GD",
            "knowledge_tags": "牛顿第二定律,斜面模型",
        },
        files={"file": ("gd_physics_2025.md", sample_md.encode("utf-8"), "text/markdown")},
    )
    assert r_up.status_code == 201
    created_id = r_up.json()["id"]
    assert "光滑斜面" in r_up.json()["extracted_text"]

    # Invalid file extension rejected -> 400
    r_bad = client.post(
        "/api/resources/upload",
        headers={"X-User-Id": "teacher_1"},
        data={"title": "非法文件", "resource_type": "homework", "subject": "math"},
        files={"file": ("malware.exe", b"MZ12345678901234567890", "application/octet-stream")},
    )
    assert r_bad.status_code == 400

    # Teacher creates a video resource link
    r_link = client.post(
        "/api/resources/link",
        headers={"X-User-Id": "teacher_1"},
        json={
            "title": "电磁感应双杆模型精讲视频",
            "resource_type": "video",
            "subject": "physics",
            "province_code": "GD",
            "knowledge_tags": ["电磁感应", "动量守恒"],
            "source_url": "https://www.bilibili.com/video/BV1test",
        },
    )
    assert r_link.status_code == 201

    # Delete created file resource
    r_del = client.delete(f"/api/resources/{created_id}", headers={"X-User-Id": "teacher_1"})
    assert r_del.status_code == 200
    assert client.get(f"/api/resources/{created_id}", headers={"X-User-Id": "teacher_1"}).status_code == 404


def test_latex_json_validator_handles_unescaped_stem_formulas():
    # Simulate an LLM returning unescaped \frac, \theta, \Delta in JSON
    raw_llm = r"""```json
    {
      "questions": [
        {
          "q_type": "mcq",
          "stem": "物体动能公式为 $E_k = \frac{1}{2}mv^2$，斜面倾角为 $\theta$，若速度变为 2 倍，动能变化 $\Delta E_k$ 为原动能的多少倍？",
          "options": ["1 倍", "2 倍", "3 倍", "4 倍"],
          "answer": "c",
          "explanation": "由 $E_k = \frac{1}{2}mv^2$ 可知新动能为 $4E_k$，变化量为 $3E_k$。",
          "knowledge_point": "动能定理",
          "difficulty": 1,
          "max_score": 5
        }
      ]
    }
    ```"""
    qs = validate_generated_questions(raw_llm)
    assert len(qs) == 1
    assert qs[0].answer == "C"
    assert r"\frac{1}{2}" in qs[0].stem
    assert r"\theta" in qs[0].stem
    assert r"\Delta" in qs[0].stem
