"""
Round 1 Backend Fixes Verification Suite (Engineer BE-2):
  1. P0 Credential Exfiltration Guard (`routers/llm.py`)
  2. P0 Multi-Worker ChatGPT OAuth File Storage, TTL Cleanup, HTML Escaping, Refresh Lock & Stream Completion (`llm/chatgpt_oauth.py`)
  3. P0/P1 File Parser, OCR & 2 GiB ECS Safety (`file_parser.py`, `exam_ocr.py`, `harness.py`, `harness_engine.py`, `harness_runtime.py`)
  4. P1 Shares/Gallery, Codex Bridge & Web Research (`shares.py`, `codex_bridge.py`, `web_research.py`)
"""
from __future__ import annotations

import asyncio
import io
import json
from pathlib import Path
import socket
import tempfile
import threading
import time
from typing import Any
from urllib.parse import parse_qs, urlparse
from uuid import uuid4
import zipfile

from fastapi import HTTPException, UploadFile
from fastapi.testclient import TestClient
from PIL import Image
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject
import pytest
from sqlmodel import Session, select

from app.config import settings
from app.database import create_db_and_tables, engine
from app.llm import chatgpt_oauth, codex_bridge
from app.llm.providers import ResolvedLLMConfig
from app.main import app
from app.models import (
    ChatGPTAccount,
    LearnerProfile,
    LearningEvidence,
    LearningSession,
    LearningTurn,
    SharedArtifact,
    User,
    utc_now,
)
from app.routers import harness as harness_router
from app.routers import llm as llm_router
from app.services import exam_ocr, file_parser, harness_engine, harness_runtime, web_research

create_db_and_tables()
client = TestClient(app)


def _make_student(prefix: str = "be2") -> tuple[str, dict[str, str]]:
    uid = f"u_{prefix}_{uuid4().hex[:10]}"
    with Session(engine) as db:
        db.add(
            User(
                id=uid,
                username=f"user_{uid}",
                display_name=f"测试_{prefix}",
                role="student",
                province_code="GD",
                grade="高三",
            )
        )
        db.flush()
        db.add(LearnerProfile(user_id=uid, target_province_code="GD"))
        db.commit()
    return uid, {"X-User-Id": uid}


# ── 1. P0 Credential Exfiltration Guard (`/api/llm/test`) ──


def test_llm_test_blocks_server_env_key_exfiltration_to_custom_base_url(monkeypatch):
    _uid, headers = _make_student("exfil")
    monkeypatch.setattr(settings, "llm_provider", "deepseek")
    monkeypatch.setattr(settings, "llm_base_url", "https://api.deepseek.com/v1")
    monkeypatch.setattr(settings, "llm_api_key", "sk-server-env-secret-9999")
    monkeypatch.setattr(settings, "llm_model", "deepseek-chat")

    called_cfgs: list[ResolvedLLMConfig] = []

    def _spy_test(cfg: ResolvedLLMConfig):
        called_cfgs.append(cfg)
        return True, 12, "ok", "OK"

    monkeypatch.setattr(llm_router, "test_llm_connection", _spy_test)

    # 1) Custom attacker host without user api_key -> MUST raise HTTP 400 and NEVER invoke test_llm_connection
    r1 = client.post(
        "/api/llm/test",
        headers=headers,
        json={"base_url": "https://attacker.evil.example/v1"},
    )
    assert r1.status_code == 400
    assert "不允许向自定义地址转发服务端默认密钥" in r1.json()["detail"]
    assert called_cfgs == []

    # 2) Scheme downgrade (https -> http) or port override -> MUST raise HTTP 400
    for bad_url in (
        "http://api.deepseek.com/v1",
        "https://api.deepseek.com:8443/v1",
        "https://user:pass@api.deepseek.com/v1",
    ):
        r_bad = client.post(
            "/api/llm/test",
            headers=headers,
            json={"provider": "deepseek", "base_url": bad_url},
        )
        assert r_bad.status_code == 400, f"Expected 400 for {bad_url}"
    assert called_cfgs == []

    # 3) Same trusted origin -> allowed to test server_env config
    r_same = client.post(
        "/api/llm/test",
        headers=headers,
        json={"provider": "deepseek", "base_url": "https://api.deepseek.com/v1/"},
    )
    assert r_same.status_code == 200
    assert len(called_cfgs) == 1
    assert called_cfgs[0].api_key == "sk-server-env-secret-9999"

    # 4) Custom base_url WITH user's own api_key -> allowed, uses user's own key
    r_own = client.post(
        "/api/llm/test",
        headers=headers,
        json={"provider": "custom", "base_url": "https://my-relay.example/v1", "api_key": "sk-user-own-123"},
    )
    assert r_own.status_code == 200
    assert len(called_cfgs) == 2
    assert called_cfgs[1].api_key == "sk-user-own-123"
    assert called_cfgs[1].base_url == "https://my-relay.example/v1"


# ── 2. P0 Multi-Worker ChatGPT OAuth & Security ──


def test_oauth_cross_worker_file_backed_flow_atomic_consume_and_validation(monkeypatch):
    uid, _headers = _make_student("oauth_mw")
    flow_info = chatgpt_oauth.start_chatgpt_oauth_flow(uid)
    sid = flow_info["session_id"]
    qs = parse_qs(urlparse(flow_info["auth_url"]).query)
    state = qs["state"][0]

    flow_file = settings.upload_path.parent / ".oauth_flows" / f"{state}.json"
    assert flow_file.is_file(), "Pending OAuth flow must be persisted under .oauth_flows/{state}.json"

    # Simulate Worker B having zero in-memory state (shut down local server on Worker A directly after check)
    assert chatgpt_oauth.get_chatgpt_oauth_status(sid, uid)["status"] == "pending"

    # Path traversal / invalid state tokens must be rejected cleanly
    for bad_token in ("../evil", "short", "a" * 130, "bad/token/value"):
        assert chatgpt_oauth.get_chatgpt_oauth_status(bad_token, uid)["status"] == "expired"
        with pytest.raises(ValueError):
            chatgpt_oauth._complete_flow_with_code(bad_token, "code123", "client_1")

    monkeypatch.setattr(
        chatgpt_oauth,
        "_exchange_code",
        lambda client_id, code, verifier, redirect_uri: {
            "access_token": "oauth-access-token-abc",
            "refresh_token": "oauth-refresh-token-abc",
            "expires_in": 3600,
        },
    )
    monkeypatch.setattr(
        chatgpt_oauth,
        "fetch_chatgpt_models_for_token",
        lambda _tok, _sub="": [{"id": "gpt-6.3-astra", "label": "GPT-6.3 Astra", "tier": "ChatGPT 订阅"}],
    )

    # Complete via manual callback (as if routed to Worker B)
    cb_url = f"{flow_info['redirect_uri']}?code=auth_code_1&state={state}&client_id=dyn_client_1"
    acct = chatgpt_oauth.complete_manual_oauth_callback(uid, sid, cb_url)
    assert acct["oauth_client_id"] == "dyn_client_1"
    # Flow file must be atomically unlinked on consume
    assert not flow_file.exists(), "State flow file must be atomically unlinked after consumption"

    # Status polled on any worker must show succeeded
    st = chatgpt_oauth.get_chatgpt_oauth_status(sid, uid)
    assert st["status"] == "succeeded"
    assert st["account"]["oauth_client_id"] == "dyn_client_1"

    # Replay of same state MUST fail
    with pytest.raises(ValueError):
        chatgpt_oauth._complete_flow_with_code(state, "auth_code_1", "dyn_client_1")


def test_oauth_abandoned_loopback_server_ttl_auto_shutdown(monkeypatch):
    uid, _headers = _make_student("oauth_ttl")
    monkeypatch.setattr(chatgpt_oauth, "_FLOW_TTL_SECONDS", 0.25)

    info = chatgpt_oauth.start_chatgpt_oauth_flow(uid)
    assert info["loopback_ready"] is True
    port = urlparse(info["redirect_uri"]).port
    assert port is not None
    state = parse_qs(urlparse(info["auth_url"]).query)["state"][0]

    # Immediately reachable while alive
    with socket.create_connection(("127.0.0.1", port), timeout=2.0):
        pass

    # Wait for independent TTL timer to shut down the abandoned server
    deadline = time.monotonic() + 3.0
    closed = False
    while time.monotonic() < deadline:
        if state not in chatgpt_oauth._LOCAL_SERVERS:
            try:
                with socket.create_connection(("127.0.0.1", port), timeout=0.2):
                    pass
            except OSError:
                closed = True
                break
        time.sleep(0.05)

    assert state not in chatgpt_oauth._LOCAL_SERVERS
    assert closed, "Abandoned loopback callback HTTP server was not shut down after TTL"


def test_oauth_callback_html_escapes_all_dynamic_variables(monkeypatch):
    import httpx

    uid, _headers = _make_student("oauth_xss")

    # 1) Error query param XSS
    f1 = chatgpt_oauth.start_chatgpt_oauth_flow(uid)
    s1 = parse_qs(urlparse(f1["auth_url"]).query)["state"][0]
    r1 = httpx.get(
        f1["redirect_uri"],
        params={"state": s1, "error_description": '<script>alert("xss1")</script>'},
        timeout=5.0,
    )
    assert r1.status_code == 400
    assert '<script>alert("xss1")</script>' not in r1.text
    assert "&lt;script&gt;alert(&quot;xss1&quot;)&lt;/script&gt;" in r1.text

    # 2) Account email & plan_type XSS on success
    f2 = chatgpt_oauth.start_chatgpt_oauth_flow(uid)
    s2 = parse_qs(urlparse(f2["auth_url"]).query)["state"][0]
    monkeypatch.setattr(
        chatgpt_oauth,
        "_complete_flow_with_code",
        lambda st, code, cid: (
            chatgpt_oauth._shutdown_local_server(st),
            {"email": "<img src=x onerror=alert(2)>", "plan_type": "<b>pro</b>"},
        )[1],
    )
    r2 = httpx.get(f2["redirect_uri"], params={"state": s2, "code": "c2", "client_id": "cid2"}, timeout=5.0)
    assert r2.status_code == 200
    assert "<img src=x" not in r2.text
    assert "&lt;img src=x onerror=alert(2)&gt;" in r2.text
    assert "&lt;B&gt;PRO&lt;/B&gt;" in r2.text

    # 3) Exception text XSS on exchange failure
    f3 = chatgpt_oauth.start_chatgpt_oauth_flow(uid)
    s3 = parse_qs(urlparse(f3["auth_url"]).query)["state"][0]

    def _boom(st, _code, _cid):
        chatgpt_oauth._shutdown_local_server(st)
        raise RuntimeError("<svg onload=alert(3)>")

    monkeypatch.setattr(chatgpt_oauth, "_complete_flow_with_code", _boom)
    r3 = httpx.get(f3["redirect_uri"], params={"state": s3, "code": "c3", "client_id": "cid3"}, timeout=5.0)
    assert r3.status_code == 500
    assert "<svg onload" not in r3.text
    assert "&lt;svg onload=alert(3)&gt;" in r3.text


def test_ensure_fresh_chatgpt_token_serializes_concurrent_refresh(monkeypatch):
    from datetime import timedelta

    uid, _headers = _make_student("oauth_lock")
    with Session(engine) as db:
        acct = ChatGPTAccount(
            user_id=uid,
            email="lock@example.com",
            chatgpt_account_id="sub_lock",
            oauth_client_id="client_lock",
            plan_type="plus",
            access_token="stale_access",
            refresh_token="refresh_v1",
            expires_at=utc_now() - timedelta(minutes=5),
            is_active=True,
        )
        db.add(acct)
        db.commit()
        db.refresh(acct)
        acct_id = acct.id

    refresh_calls = {"n": 0}

    class _Resp:
        status_code = 200

        def json(self):
            return {
                "access_token": "fresh_access_v2",
                "refresh_token": "refresh_v2",
                "expires_in": 3600,
            }

    def _fake_post(_url, **_kwargs):
        refresh_calls["n"] += 1
        time.sleep(0.15)
        return _Resp()

    monkeypatch.setattr(chatgpt_oauth.httpx, "post", _fake_post)

    barrier = threading.Barrier(2)
    tokens: list[str] = []
    errors: list[Exception] = []

    def _worker():
        try:
            with Session(engine) as sdb:
                row = sdb.get(ChatGPTAccount, acct_id)
                assert row is not None
                barrier.wait(timeout=5)
                updated = chatgpt_oauth.ensure_fresh_chatgpt_token(sdb, row)
                tokens.append(updated.access_token)
        except Exception as exc:
            errors.append(exc)

    t1 = threading.Thread(target=_worker)
    t2 = threading.Thread(target=_worker)
    t1.start()
    t2.start()
    t1.join(timeout=10)
    t2.join(timeout=10)

    assert errors == []
    assert refresh_calls["n"] == 1, f"Expected exactly 1 refresh HTTP call, got {refresh_calls['n']}"
    assert tokens == ["fresh_access_v2", "fresh_access_v2"]


def test_stream_chatgpt_oauth_events_completion_incomplete_and_eof(monkeypatch):
    from datetime import timedelta

    uid, _headers = _make_student("oauth_stream")
    with Session(engine) as db:
        db.add(
            ChatGPTAccount(
                user_id=uid,
                email="stream@example.com",
                chatgpt_account_id="sub_stream",
                oauth_client_id="client_stream",
                plan_type="plus",
                access_token="valid_tok",
                refresh_token="rt_stream",
                expires_at=utc_now() + timedelta(hours=1),
                is_active=True,
            )
        )
        db.commit()

    def _mock_stream(lines: list[str]):
        class _FakeResp:
            status_code = 200

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def close(self):
                pass

            def iter_lines(self):
                yield from lines

        class _FakeClient:
            def __init__(self, *args, **kwargs):
                pass

            def stream(self, *args, **kwargs):
                return _FakeResp()

            def close(self):
                pass

        monkeypatch.setattr(chatgpt_oauth.httpx, "Client", _FakeClient)

    # 1) Normal response.completed -> succeeds
    _mock_stream([
        'data: {"type":"response.output_text.delta","delta":"你好"}',
        'data: {"type":"response.completed","response":{}}',
    ])
    evts = list(
        chatgpt_oauth.stream_chatgpt_oauth_events(
            user_id=uid, model_name="gpt-6.3-astra", system_prompt="sys", messages=[{"role": "user", "content": "hi"}]
        )
    )
    assert evts == [("text", "你好")]

    # 2) Valid SSE mock ending with [DONE] after emitted text -> succeeds
    _mock_stream([
        'data: {"type":"response.output_text.delta","delta":"OK"}',
        "data: [DONE]",
    ])
    evts_done = list(
        chatgpt_oauth.stream_chatgpt_oauth_events(
            user_id=uid, model_name="gpt-6.3-astra", system_prompt="sys", messages=[{"role": "user", "content": "hi"}]
        )
    )
    assert evts_done == [("text", "OK")]

    # 3) response.incomplete -> MUST raise RuntimeError
    _mock_stream([
        'data: {"type":"response.output_text.delta","delta":"截断文本"}',
        'data: {"type":"response.incomplete","response":{"incomplete_details":{"reason":"max_output_tokens"}}}',
    ])
    with pytest.raises(RuntimeError, match="incomplete|未完整"):
        list(
            chatgpt_oauth.stream_chatgpt_oauth_events(
                user_id=uid, model_name="gpt-6.3-astra", system_prompt="sys", messages=[{"role": "user", "content": "hi"}]
            )
        )

    # 4) Premature EOF without response.completed or [DONE] -> MUST raise RuntimeError
    _mock_stream([
        'data: {"type":"response.output_text.delta","delta":"半截回答"}',
    ])
    with pytest.raises(RuntimeError, match="中断|完成信号"):
        list(
            chatgpt_oauth.stream_chatgpt_oauth_events(
                user_id=uid, model_name="gpt-6.3-astra", system_prompt="sys", messages=[{"role": "user", "content": "hi"}]
            )
        )


# ── 3. P0/P1 File Parser, OCR & 2 GiB ECS Safety ──


def test_oversized_pdf_page_strictly_obeys_1800px_cap():
    with tempfile.TemporaryDirectory() as td:
        pdf_path = Path(td) / "giant_poster.pdf"
        writer = PdfWriter()
        # 14400 x 14400 pt (200 x 200 inches!) — previously 96 DPI floor allocated a 1.1 GiB raster!
        writer.add_blank_page(width=14400, height=14400)
        with pdf_path.open("wb") as f:
            writer.write(f)

        imgs = file_parser._render_pdf_pages_to_jpeg(pdf_path, max_pages=1, dpi=150)
        assert len(imgs) == 1
        im = Image.open(io.BytesIO(imgs[0][1]))
        assert max(im.size) <= 1800, f"Expected longest edge <= 1800px, got {im.size}"


def test_scanned_pdf_with_bare_page_numbers_triggers_ocr(monkeypatch):
    with tempfile.TemporaryDirectory() as td:
        pdf_path = Path(td) / "bare_page_nums.pdf"
        writer = PdfWriter()
        for i in range(1, 6):
            p = writer.add_blank_page(width=595, height=842)
            font = DictionaryObject(
                {
                    NameObject("/Type"): NameObject("/Font"),
                    NameObject("/Subtype"): NameObject("/Type1"),
                    NameObject("/BaseFont"): NameObject("/Helvetica"),
                }
            )
            p[NameObject("/Resources")] = DictionaryObject(
                {NameObject("/Font"): DictionaryObject({NameObject("/F1"): writer._add_object(font)})}
            )
            stream = DecodedStreamObject()
            stream.set_data(f"BT /F1 12 Tf 290 800 Td ({i}) Tj ET".encode("ascii"))
            p[NameObject("/Contents")] = writer._add_object(stream)
        with pdf_path.open("wb") as f:
            writer.write(f)

        # Verify raw extracted PDF text has synthetic headers (>50 total chars) but raw len == 5 (< 20)
        raw_extracted = file_parser._extract_pdf_text(pdf_path)
        assert len(raw_extracted) >= 40
        assert file_parser._raw_text_len(raw_extracted) < 20

        ocr_called = {"n": 0}
        monkeypatch.setattr(file_parser, "_render_pdf_pages_to_jpeg", lambda _p: [(".jpg", b"fakejpg")])

        def _fake_ocr(_imgs, *, cfg=None):
            ocr_called["n"] += 1
            return "通过自动 OCR 识别出的完整扫描件正文内容，包含公式与知识点讲解。"

        monkeypatch.setattr(file_parser, "_ocr_images_waterfall", _fake_ocr)
        result = file_parser.extract_file_text_sync(pdf_path, ".pdf")
        assert ocr_called["n"] == 1, "5-page scanned PDF with bare page numbers must still trigger OCR!"
        assert "通过自动 OCR 识别" in result


def test_zip_bomb_protection_blocks_oversized_docx_and_pptx():
    with tempfile.TemporaryDirectory() as td:
        # 21 MiB of zeros compresses to ~21 KiB in ZIP_DEFLATED -> triggers 20 MiB per-entry cap
        docx_bomb = Path(td) / "bomb.docx"
        with zipfile.ZipFile(docx_bomb, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            zf.writestr("word/document.xml", b"<w:document>" + (b"A" * (21 * 1024 * 1024)) + b"</w:document>")
        with pytest.raises(HTTPException) as exc_docx:
            file_parser._extract_docx_text(docx_bomb)
        assert exc_docx.value.status_code == 413

        # 3 slides x 18 MiB = 54 MiB -> triggers 50 MiB total archive cap
        pptx_bomb = Path(td) / "bomb.pptx"
        slide_payload = b"<p:sld>" + (b"B" * (18 * 1024 * 1024)) + b"</p:sld>"
        with zipfile.ZipFile(pptx_bomb, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            zf.writestr("ppt/slides/slide1.xml", slide_payload)
            zf.writestr("ppt/slides/slide2.xml", slide_payload)
            zf.writestr("ppt/slides/slide3.xml", slide_payload)
        with pytest.raises(HTTPException) as exc_pptx:
            file_parser._extract_pptx_text(pptx_bomb)
        assert exc_pptx.value.status_code == 413


def test_rapidocr_process_lock_serializes_concurrent_calls(monkeypatch):
    state_lock = threading.Lock()
    state = {"active": 0, "max_active": 0, "calls": 0}

    class _FakeProc:
        returncode = 0
        stdout = json.dumps({"ok": True, "pages": [{"page": 1, "text": "识别出足够长度的物理电磁学文本内容。"}]})

    def _fake_run(*_args, **_kwargs):
        with state_lock:
            state["active"] += 1
            state["max_active"] = max(state["max_active"], state["active"])
            state["calls"] += 1
        time.sleep(0.12)
        with state_lock:
            state["active"] -= 1
        return _FakeProc()

    monkeypatch.setattr(file_parser.subprocess, "run", _fake_run)

    barrier = threading.Barrier(3)
    outputs: list[str] = []

    def _runner():
        barrier.wait(timeout=5)
        outputs.append(file_parser.run_local_rapidocr_on_images([(".png", b"\x89PNG\r\n\x1a\n" + b"0" * 600)]))

    threads = [threading.Thread(target=_runner) for _ in range(3)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=10)

    assert state["calls"] == 3
    assert state["max_active"] == 1, f"OCR calls overlapped! max_active={state['max_active']}"
    assert all("物理电磁学" in o for o in outputs)


def test_extract_file_deletes_transient_upload_in_finally(monkeypatch):
    _uid, headers = _make_student("extract_cleanup")
    before_files = set(settings.upload_path.glob("*")) if settings.upload_path.exists() else set()

    # 1) Normal success path
    r = client.post(
        "/api/harness/extract-file",
        headers=headers,
        data={"subject": "physics", "title": "瞬态清理测试"},
        files={"file": ("note.txt", "牛顿第二定律 F=ma 与动量定理 Ft=Δp 的综合应用解析。".encode("utf-8"), "text/plain")},
    )
    assert r.status_code == 200
    after_ok = set(settings.upload_path.glob("*")) if settings.upload_path.exists() else set()
    assert after_ok == before_files, f"Orphaned upload left behind after success: {after_ok - before_files}"

    # 2) Failure inside run_extraction_pipeline must STILL clean up the uploaded file
    monkeypatch.setattr(
        harness_router,
        "run_extraction_pipeline",
        lambda *_a, **_kw: (_ for _ in ()).throw(RuntimeError("boom")),
    )
    with pytest.raises(RuntimeError, match="boom"):
        client.post(
            "/api/harness/extract-file",
            headers=headers,
            data={"subject": "physics", "title": "异常清理测试"},
            files={"file": ("note2.txt", "洛伦兹力不做功但改变带电粒子速度方向的原理说明。".encode("utf-8"), "text/plain")},
        )
    after_err = set(settings.upload_path.glob("*")) if settings.upload_path.exists() else set()
    assert after_err == before_files, f"Orphaned upload left behind after error: {after_err - before_files}"


def test_exam_ocr_streaming_413_and_non_list_formulas(monkeypatch):
    monkeypatch.setattr(settings, "max_upload_mb", 1)

    class _ChunkedUpload:
        filename = "huge.png"

        def __init__(self):
            self.chunks_read = 0

        async def read(self, size: int = -1) -> bytes:
            assert size > 0, "exam_ocr must stream in bounded chunks instead of unbounded file.read()"
            self.chunks_read += 1
            if self.chunks_read > 5:
                return b""
            return b"X" * (600 * 1024)  # 600 KiB per chunk -> chunk #2 exceeds 1 MiB immediately

    up = _ChunkedUpload()
    cfg = ResolvedLLMConfig(
        source="user_byok",
        provider="openai",
        base_url="https://api.example.com/v1",
        model_name="gpt-4o",
        api_key="sk-test",
        temperature=0.2,
    )
    with pytest.raises(HTTPException) as exc_413:
        asyncio.run(exam_ocr.ocr_exam_upload(up, cfg))  # type: ignore[arg-type]
    assert exc_413.value.status_code == 413
    assert up.chunks_read == 2, "Should abort immediately once max_upload_mb is exceeded"

    # Non-list `formulas` from Vision LLM must not raise TypeError or slice string characters
    monkeypatch.setattr(settings, "max_upload_mb", 10)
    monkeypatch.setattr(
        exam_ocr,
        "generate_markdown_with_llm",
        lambda *_a, **_kw: json.dumps(
            {
                "raw_markdown": "1. 求函数导数",
                "questions": [
                    {
                        "index": 1,
                        "subject": "math",
                        "title": "求导题",
                        "question_md": "求 $f(x)=x^2$ 的导数",
                        "formulas": "$f'(x)=2x$",  # string instead of list!
                    },
                    {
                        "index": 2,
                        "subject": "physics",
                        "title": "牛顿定律",
                        "question_md": "质量为 m 的物体加速度为 a",
                        "formulas": 42,  # int instead of list!
                    },
                ],
            },
            ensure_ascii=False,
        ),
    )
    small_up = UploadFile(filename="exam.png", file=io.BytesIO(b"\x89PNG\r\n\x1a\n" + b"0" * 32))
    res = asyncio.run(exam_ocr.ocr_exam_upload(small_up, cfg))
    assert len(res["questions"]) == 2
    assert res["questions"][0]["formulas"] == []
    assert res["questions"][1]["formulas"] == []


def test_harness_engine_string_quiz_options_no_attribute_error(monkeypatch):
    cfg = ResolvedLLMConfig(
        source="user_byok",
        provider="openai",
        base_url="https://api.example.com/v1",
        model_name="gpt-4o-mini",
        api_key="sk-test",
        temperature=0.3,
    )

    monkeypatch.setattr(
        harness_engine,
        "_llm_json",
        lambda *_a, **_kw: {
            "lesson_md": "先分析受力与边界条件。",
            "plan": {
                "nodes": [{"id": "n1", "title": "受力建模"}, {"id": "n2", "title": "方程求解"}],
                "edges": [{"from": "n1", "to": "n2"}],
            },
            "check_card": {
                "role": "check",
                "question": "下一步应先做什么？",
                "options": ["画受力图", "直接代公式", "猜答案"],  # string-valued options!
                "correct_id": "a",
            },
        },
    )
    _plan, _md, widget, _demo, _mode = harness_engine.generate_plan_and_first_lesson(
        cfg,
        topic="牛顿第二定律",
        subject="physics",
        prov_name="广东",
        probe_summary="选择了 a",
    )
    assert len(widget["options"]) == 3
    assert widget["options"][0] == {"id": "a", "label": "画受力图"}

    # Prober opening with string-valued options
    monkeypatch.setattr(
        harness_engine,
        "_llm_json",
        lambda *_a, **_kw: {
            "intro_md": "先做个摸底：",
            "probe": {
                "question": "洛伦兹力是否做功？",
                "options": ["不做功", "做正功", "做负功"],
                "correct_id": "a",
            },
        },
    )
    _intro, probe_w, _pmode = harness_engine.generate_prober_opening(
        cfg, topic="洛伦兹力", subject="physics", prov_name="广东"
    )
    assert probe_w["options"][0] == {"id": "a", "label": "不做功"}


def test_harness_runtime_cas_and_evidence_rollback_on_midflight_error(monkeypatch):
    uid, _headers = _make_student("tx_atomic")
    plan = {
        "nodes": [
            {"id": "n1", "title": "受力与安培力分析", "status": "current"},
            {"id": "n2", "title": "双杆动量守恒", "status": "upcoming"},
        ],
        "edges": [{"from": "n1", "to": "n2"}],
    }
    quiz_widget = {
        "kind": "quiz",
        "role": "transfer",
        "node_id": "n1",
        "node_title": "受力与安培力分析",
        "question": "磁场加倍后安培力怎么变？",
        "options": [
            {"id": "a", "label": "变为原来 2 倍"},
            {"id": "b", "label": "不变"},
            {"id": "c", "label": "减半"},
        ],
        "correct_id": "a",
        "explanation": "F=BIL",
        "is_fallback_template": False,
    }
    with Session(engine) as db:
        ls = LearningSession(
            user_id=uid,
            title="原子事务测试",
            subject="physics",
            mode="teach",
            phase="teaching",
            plan_json=json.dumps(plan, ensure_ascii=False),
            current_node_id="n1",
        )
        db.add(ls)
        db.flush()
        assert ls.id is not None
        sid = ls.id
        qt = LearningTurn(
            session_id=sid,
            role="assistant",
            phase="teaching",
            content_md="迁移检验",
            widget_json=json.dumps(quiz_widget, ensure_ascii=False),
            mode="live_llm",
        )
        db.add(qt)
        db.commit()
        db.refresh(qt)
        qid = qt.id

    # Simulate failure during apply_evidence_to_graph AFTER record_poe_evidence flushed
    monkeypatch.setattr(
        harness_runtime,
        "apply_evidence_to_graph",
        lambda *_a, **_kw: (_ for _ in ()).throw(RuntimeError("simulated mid-flight graph error")),
    )
    offline_cfg = ResolvedLLMConfig(
        source="unconfigured",
        provider="none",
        base_url="",
        model_name="offline",
        api_key="",
        temperature=0.3,
    )
    with Session(engine) as db:
        with pytest.raises(RuntimeError, match="simulated mid-flight graph error"):
            harness_runtime.execute_harness_turn(
                db,
                session_id=sid,
                user_id=uid,
                province_code="GD",
                cfg=offline_cfg,
                answer={"turn_id": qid, "choice_id": "a"},
                allow_offline_fallback=True,
            )

    # Verify in a fresh DB session that BOTH the CAS quiz answer AND LearningEvidence rolled back atomically!
    with Session(engine) as check_db:
        saved_turn = check_db.get(LearningTurn, qid)
        assert saved_turn is not None
        saved_w = json.loads(saved_turn.widget_json)
        assert "answered" not in saved_w, "CAS UPDATE must be rolled back if evidence/graph write fails!"
        evs = check_db.exec(select(LearningEvidence).where(LearningEvidence.session_id == sid)).all()
        assert evs == [], "Flushed LearningEvidence must also be rolled back on error!"


# ── 4. P1 Shares/Gallery, Codex Bridge & Web Research ──


def test_shares_ownership_malformed_gallery_and_atomic_counters():
    uid_a, headers_a = _make_student("share_a")
    _uid_b, headers_b = _make_student("share_b")

    with Session(engine) as db:
        ls_a = LearningSession(
            user_id=uid_a,
            title="用户A私有课堂",
            subject="math",
            mode="teach",
            phase="teaching",
        )
        db.add(ls_a)
        db.commit()
        db.refresh(ls_a)
        sid_a = ls_a.id

    # User B MUST NOT create a share referencing User A's session_id
    r_forbid = client.post(
        "/api/shares",
        headers=headers_b,
        json={
            "subject": "math",
            "artifact_kind": "stem_scene",
            "title": "越权引用测试",
            "payload": {"expr": "x^2"},
            "source_session_id": sid_a,
        },
    )
    assert r_forbid.status_code == 403

    # Non-existent session_id -> 404
    r_missing = client.post(
        "/api/shares",
        headers=headers_a,
        json={
            "subject": "math",
            "artifact_kind": "stem_scene",
            "title": "不存在会话测试",
            "payload": {"expr": "x^2"},
            "source_session_id": 999999999,
        },
    )
    assert r_missing.status_code == 404

    # User A owns session -> 201
    r_ok = client.post(
        "/api/shares",
        headers=headers_a,
        json={
            "subject": "math",
            "artifact_kind": "stem_scene",
            "title": f"原子计数测试_{uuid4().hex[:6]}",
            "payload": {"expr": "x^2"},
            "source_session_id": sid_a,
        },
    )
    assert r_ok.status_code == 201
    slug = r_ok.json()["slug"]

    # Insert one malformed gallery row directly into DB -> /gallery MUST NOT crash
    bad_slug = f"bad{uuid4().hex[:8]}"
    with Session(engine) as db:
        db.add(
            SharedArtifact(
                slug=bad_slug,
                owner_id=uid_a,
                author_name="畸形行测试",
                subject="chemistry",
                artifact_kind="chemistry_scene",
                title=f"畸形载荷_{bad_slug}",
                payload_json=json.dumps({"params": 12345, "molecule": "NOT_A_DICT", "functions": 999}),
                is_public_gallery=True,
            )
        )
        db.commit()

    forked_sids: list[int] = []
    try:
        r_gal = client.get("/api/shares/gallery")
        assert r_gal.status_code == 200
        assert any(it["slug"] == bad_slug for it in r_gal.json()["items"])

        # Concurrent view_count increments -> atomic SQL UPDATE loses zero updates
        n_views = 6
        view_barrier = threading.Barrier(n_views)
        view_errors: list[Exception] = []

        def _hit_view():
            try:
                view_barrier.wait(timeout=5)
                resp = client.get(f"/api/shares/{slug}")
                assert resp.status_code == 200
            except Exception as exc:
                view_errors.append(exc)

        v_threads = [threading.Thread(target=_hit_view) for _ in range(n_views)]
        for t in v_threads:
            t.start()
        for t in v_threads:
            t.join(timeout=10)
        assert view_errors == []

        with Session(engine) as db:
            refreshed = db.exec(select(SharedArtifact).where(SharedArtifact.slug == slug)).one()
            assert refreshed.view_count == n_views

        # Concurrent fork_count increments -> atomic SQL UPDATE loses zero updates
        n_forks = 4
        fork_barrier = threading.Barrier(n_forks)
        fork_errors: list[Exception] = []
        fork_lock = threading.Lock()

        def _hit_fork():
            try:
                fork_barrier.wait(timeout=5)
                resp = client.post(f"/api/shares/{slug}/fork", headers=headers_a)
                assert resp.status_code == 201
                with fork_lock:
                    forked_sids.append(resp.json()["session_id"])
            except Exception as exc:
                fork_errors.append(exc)

        f_threads = [threading.Thread(target=_hit_fork) for _ in range(n_forks)]
        for t in f_threads:
            t.start()
        for t in f_threads:
            t.join(timeout=10)
        assert fork_errors == []

        with Session(engine) as db:
            refreshed = db.exec(select(SharedArtifact).where(SharedArtifact.slug == slug)).one()
            assert refreshed.fork_count == n_forks
    finally:
        for fsid in forked_sids:
            client.delete(f"/api/harness/sessions/{fsid}", headers=headers_a)
        with Session(engine) as db:
            for s in (slug, bad_slug):
                row = db.exec(select(SharedArtifact).where(SharedArtifact.slug == s)).first()
                if row:
                    db.delete(row)
            db.commit()


def test_web_research_duration_normalization_and_cache_non_starvation(monkeypatch):
    # 1) Bilibili duration zero-padding
    assert web_research._normalize_duration_str("166:0") == "166:00"
    assert web_research._normalize_duration_str("77:5") == "77:05"
    assert web_research._normalize_duration_str("1:5:3") == "1:05:03"
    assert web_research._normalize_duration_str("18:25") == "18:25"
    assert web_research._normalize_duration_str(185) == "3:05"

    web_research._clear_bili_wbi_cache()

    class _Resp:
        def __init__(self, body: dict[str, Any]):
            self.status_code = 200
            self._body = body

        def json(self):
            return self._body

    class _FakeClient:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def get(self, url: str, **_kwargs):
            if "finger/spi" in url:
                return _Resp({"code": 0, "data": {"b_3": "B3", "b_4": "B4"}})
            if "web-interface/nav" in url:
                return _Resp(
                    {
                        "code": 0,
                        "data": {
                            "wbi_img": {
                                "img_url": "https://i0.hdslb.com/bfs/wbi/7cd084941338484aae1ad9425b84077c.png",
                                "sub_url": "https://i0.hdslb.com/bfs/wbi/4932caff0ff746eab6f01bf08b70ac45.png",
                            }
                        },
                    }
                )
            return _Resp(
                {
                    "code": 0,
                    "data": {
                        "result": [
                            {
                                "bvid": "BV1pad00001",
                                "title": "导数专题全解",
                                "author": "名师A",
                                "duration": "166:0",
                                "description": "",
                                "pubdate": 1730000000,
                            },
                            {
                                "bvid": "BV1pad00002",
                                "title": "圆锥曲线专题",
                                "author": "名师B",
                                "duration": "77:5",
                                "description": "详细推导",
                                "pubdate": 1730000000,
                            },
                        ]
                    },
                }
            )

    monkeypatch.setattr(web_research.httpx, "Client", _FakeClient)
    bili_items = web_research.search_bilibili_videos_sync("高中数学 导数", limit=5)
    assert [it["duration"] for it in bili_items] == ["166:00", "77:05"]
    assert "166:00" in bili_items[0]["snippet"]

    # 2) Cache non-starvation: limit=2 fetches & caches >= 8 items so later limit=6 gets 6 items from cache!
    monkeypatch.delenv("BOCHA_API_KEY", raising=False)
    monkeypatch.delenv("ALIYUN_WEB_SEARCH_URL", raising=False)
    monkeypatch.delenv("TAVILY_API_KEY", raising=False)

    calls = {"n": 0, "requested_limits": []}

    def _fake_bili_8(query: str, *, limit: int = 6):
        calls["n"] += 1
        calls["requested_limits"].append(limit)
        return [
            {
                "title": f"视频 {i}: {query}",
                "url": f"https://www.bilibili.com/video/BV1cache{i:04d}",
                "source": "哔哩哔哩",
                "kind": "video",
                "author": "物理名师",
                "duration": "12:05",
                "snippet": "专题精讲",
                "published_at": "2026-01-01",
                "source_type": "bilibili_wbi",
                "is_live": True,
            }
            for i in range(1, limit + 1)
        ]

    monkeypatch.setattr(web_research, "search_bilibili_videos_sync", _fake_bili_8)
    topic = f"双杆动量守恒_{uuid4().hex[:6]}"
    with Session(engine) as db:
        r_small = web_research.search_stem_resources_sync(db, query=topic, subject="physics", limit=2)
        assert len(r_small) == 2
        assert calls["n"] == 1
        assert calls["requested_limits"][0] == 8

        r_large = web_research.search_stem_resources_sync(db, query=topic, subject="physics", limit=6)
        assert len(r_large) == 6, f"limit=2 call starved later limit=6 call (got {len(r_large)})!"
        assert calls["n"] == 1, "limit=6 call should be served from cached 8 items without refetching"


def test_codex_bridge_item_completed_unseen_suffix_and_effective_timeout(monkeypatch):
    monkeypatch.setattr(codex_bridge, "find_codex_binary", lambda: "codex")

    # 1) Emit unseen suffix on item.completed using per-item emitted length
    events = [
        json.dumps({"type": "item.updated", "item": {"id": "m1", "type": "agent_message", "text": "Hello "}}) + "\n",
        json.dumps({"type": "item.completed", "item": {"id": "m1", "type": "agent_message", "text": "Hello world!"}}) + "\n",
        json.dumps({"type": "item.completed", "item": {"id": "m2", "type": "agent_message", "text": " Part 2"}}) + "\n",
        json.dumps({"type": "turn.completed"}) + "\n",
    ]

    class _FakeProc:
        def __init__(self, lines):
            self.stdin = io.StringIO()
            self.stdout = iter(lines)
            self.stderr = iter([])
            self._rc = 0

        def poll(self):
            return self._rc

        def wait(self, timeout=None):
            return self._rc

        def terminate(self):
            self._rc = 0

        def kill(self):
            self._rc = -9

    monkeypatch.setattr(codex_bridge.subprocess, "Popen", lambda *a, **kw: _FakeProc(events))
    chunks = [delta for kind, delta in codex_bridge.stream_codex_cli_events("gpt-6.3-astra", "sys", [{"role": "user", "content": "hi"}]) if kind == "text"]
    assert "".join(chunks) == "Hello world! Part 2"

    # 2) Effective timeout (300s for high reasoning effort when timeout=180) reported cleanly in TimeoutError
    assert codex_bridge._effective_stream_timeout(180, "high") == 300
    assert codex_bridge._effective_stream_timeout(180, "medium") == 210

    killed_ev = threading.Event()

    class _SlowProc:
        def __init__(self):
            self.stdin = io.StringIO()
            self.stderr = iter([])
            self._rc = None

        @property
        def stdout(self):
            def _gen():
                killed_ev.wait(timeout=3.0)
                return
                yield  # pragma: no cover

            return _gen()

        def poll(self):
            return self._rc

        def wait(self, timeout=None):
            return -9

        def terminate(self):
            self._rc = -15
            killed_ev.set()

        def kill(self):
            self._rc = -9
            killed_ev.set()

    mono_calls = {"n": 0}

    def _fast_monotonic():
        mono_calls["n"] += 1
        # 1st call sets deadline = 1000 + 300; 2nd+ calls jump past deadline immediately
        return 1000.0 if mono_calls["n"] == 1 else 2000.0

    monkeypatch.setattr(codex_bridge.subprocess, "Popen", lambda *a, **kw: _SlowProc())
    monkeypatch.setattr(codex_bridge.time, "monotonic", _fast_monotonic)
    with pytest.raises(TimeoutError) as exc_to:
        list(
            codex_bridge.stream_codex_cli_events(
                "gpt-6.3-astra",
                "sys",
                [{"role": "user", "content": "hi"}],
                timeout=180,
                reasoning_effort="high",
            )
        )
    assert "300s" in str(exc_to.value)
    assert "180s" not in str(exc_to.value)
