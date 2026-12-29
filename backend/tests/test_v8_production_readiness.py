from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.config import Settings, settings
from app.database import _build_engine
from app.main import app, mount_frontend_spa
from app.security import create_access_token, decode_access_token, get_signing_secret, validate_production_security


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setattr(settings, "allow_demo_auth", False)
    with TestClient(app) as client:
        yield client


def test_portable_storage(tmp_path, monkeypatch):
    for field in ("DATABASE_URL", "UPLOAD_DIR", "EXPORT_DIR", "VAULT_DIR"):
        monkeypatch.delenv(field, raising=False)
    root = tmp_path / "OrreryData"
    cfg = Settings(_env_file=None, orrery_data_dir=str(root))
    assert cfg.data_root_path == root
    assert cfg.database_url == f"sqlite:///{(root / 'orrery.db').as_posix()}"
    assert cfg.upload_path == root / "uploads"
    assert cfg.export_path == root / "exports"
    assert cfg.vault_dir == str(root / "vaults")
    engine = _build_engine(cfg.database_url)
    try:
        with engine.connect():
            assert (root / "orrery.db").is_file()
    finally:
        engine.dispose()
    monkeypatch.setenv("DATABASE_URL", "sqlite:///:memory:")
    explicit = Settings(_env_file=None, orrery_data_dir=str(root), vault_dir="custom")
    assert explicit.database_url == "sqlite:///:memory:"
    assert explicit.vault_dir == "custom"


def test_portable_key(tmp_path, monkeypatch):
    monkeypatch.setenv("AUTH_SECRET_KEY", "")
    monkeypatch.setattr(settings, "app_mode", "local")
    monkeypatch.setattr(settings, "orrery_data_dir", str(tmp_path))
    key = get_signing_secret()
    assert len(key) == 64
    assert key == (tmp_path / ".orrery_secret_key").read_bytes() == get_signing_secret()


@pytest.mark.parametrize("secret", ["", "short", "replace_with_a_long_random_secret",
                                    "change_this_to_a_64_char_random_secret_key"])
def test_production_secret(monkeypatch, secret):
    monkeypatch.setattr(settings, "app_mode", "production")
    monkeypatch.setenv("AUTH_SECRET_KEY", secret)
    with pytest.raises(RuntimeError, match="AUTH_SECRET_KEY"):
        validate_production_security()
    with pytest.raises(RuntimeError, match="AUTH_SECRET_KEY"):
        with TestClient(app):
            pass
    monkeypatch.setenv("AUTH_SECRET_KEY", uuid4().hex)
    validate_production_security()
    token = create_access_token("test", "student")
    assert decode_access_token(token)["sub"] == "test"
    monkeypatch.setenv("AUTH_SECRET_KEY", secret)
    with pytest.raises(RuntimeError):
        decode_access_token(token)


def test_bearer_only(client):
    for path in ("/api/auth/me", "/api/vault/stats", "/api/users"):
        for headers in ({}, {"X-User-Id": "teacher_1"}, {"X-User-Id": "student_a"},
                        {"Authorization": "Bearer invalid", "X-User-Id": "teacher_1"}):
            assert client.get(path, headers=headers).status_code == 401
    credentials = {"username": uuid4().hex, "password": "original"}
    registered = client.post("/api/auth/register", json=dict(credentials, display_name="Test"))
    assert registered.status_code == 201
    login = client.post("/api/auth/login", json=credentials)
    assert login.status_code == 200
    for response in (registered, login):
        headers = {"Authorization": "Bearer " + response.json()["access_token"], "X-User-Id": "teacher_1"}
        assert client.get("/api/auth/me", headers=headers).json() == registered.json()["user"]
        assert client.get("/api/vault/stats", headers=headers).status_code == 200
        assert client.get("/api/users", headers=headers).json() == [registered.json()["user"]]


def test_password_change(client):
    credentials = {"username": uuid4().hex, "password": "original"}
    registered = client.post("/api/auth/register", json=dict(credentials, display_name="Test"))
    headers = {"Authorization": "Bearer " + registered.json()["access_token"]}
    body = {"current_password": "wrong", "new_password": "x" * 128}
    url = "/api/auth/change-password"
    assert client.post(url, headers=headers, json=body).status_code == 400
    body["current_password"] = credentials["password"]
    assert client.post(url, headers=headers, json=body).json() == {"ok": True}
    old = client.post("/api/auth/login", json=credentials)
    assert old.status_code == 401 and "123456" not in old.text
    credentials["password"] = body["new_password"]
    assert client.post("/api/auth/login", json=credentials).status_code == 200
    assert client.post("/api/auth/logout", headers=headers).json() == {"ok": True}


def test_health(client, tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "orrery_data_dir", str(tmp_path))
    for mode in ("local", "production"):
        monkeypatch.setattr(settings, "app_mode", mode)
        data = client.get("/api/health").json()
        assert data["database_ok"] is True and data["database"] == "sqlite"
        assert data["mode"] == mode and data["allow_demo_auth"] is False
        assert data["app"] == "Orrery" and data["version"] == "7.0.0"
        assert data["portable_data_dir"] == (str(tmp_path) if mode == "local" else None)


def test_spa(tmp_path):
    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "geo").mkdir()
    (tmp_path / "private.txt").write_text("private")
    (dist / "index.html").write_text("shell")
    files = ["assets/main.js", "geo/china.json", "manifest.webmanifest", "sw.js"]
    for file in files:
        (dist / file).write_text(file)
    site = FastAPI()
    mount_frontend_spa(site, dist)
    with TestClient(site) as client:
        page = client.get("/me/vault")
        assert page.text == "shell" and page.headers["cache-control"] == "no-cache"
        for file in files:
            assert client.get("/" + file).text == file
        for path in ("/api", "/api/nonexistent", "/assets/missing.js", "/downloads/missing.exe",
                     "/%2e%2e/private.txt", "/%2e%2e/%2e%2e/etc/passwd"):
            response = client.get(path)
            assert response.status_code == 404 and "shell" not in response.text


def test_download_manifest_links_return_the_advertised_file(client, tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "downloads_dir", str(tmp_path))
    assert client.get("/api/downloads/manifest").json()["items"] == []
    assert client.get("/downloads/latest-windows").status_code == 404

    name = "Orrery #1 中文.exe"
    payload = b"test installer"
    (tmp_path / name).write_bytes(payload)
    (tmp_path / "draft.txt").write_text("unpublished")
    items = client.get("/api/downloads/manifest").json()["items"]
    assert [item["filename"] for item in items] == [name]
    assert items[0]["size_bytes"] == len(payload)
    for url in (items[0]["url"], "/downloads/latest-windows"):
        response = client.get(url)
        assert response.status_code == 200 and response.content == payload
        assert response.headers["content-disposition"].startswith("attachment")
    assert client.get("/downloads/draft.txt").status_code == 404


def test_production_init_db_fk_safe_and_locks_demo_passwords(tmp_path, monkeypatch):
    from sqlalchemy import event
    from sqlmodel import Session, select

    import app.database as database_mod
    import init_db
    from app.models import Classroom, CurriculumChapter, ProvinceProfile, Quiz, Resource, StudyNote, Textbook, User
    from app.security import verify_password

    def _make_fk_engine(db_path):
        eng = _build_engine(f"sqlite:///{db_path.as_posix()}")

        @event.listens_for(eng, "connect")
        def _set_sqlite_pragma(dbapi_connection, _connection_record):
            cursor = dbapi_connection.cursor()
            cursor.execute("PRAGMA foreign_keys=ON")
            cursor.close()

        return eng

    # 0) Clean start (default SEED_DEMO_DATA=False): ZERO fake users/notes/classes/quizzes/resources/textbooks;
    #    ONLY static 32 provinces and 30 syllabus chapters exist.
    clean_engine = _make_fk_engine(tmp_path / "clean_default.db")
    try:
        monkeypatch.setattr(database_mod, "engine", clean_engine)
        monkeypatch.setattr(init_db, "engine", clean_engine)
        monkeypatch.setattr(settings, "seed_demo_data", False)
        monkeypatch.setattr(settings, "allow_demo_auth", False)

        init_db.seed_all()

        with Session(clean_engine) as db:
            assert len(db.exec(select(ProvinceProfile)).all()) == 32
            assert len(db.exec(select(CurriculumChapter)).all()) == 30
            assert len(db.exec(select(User)).all()) == 0
            assert len(db.exec(select(StudyNote)).all()) == 0
            assert len(db.exec(select(Classroom)).all()) == 0
            assert len(db.exec(select(Quiz)).all()) == 0
            assert len(db.exec(select(Resource)).all()) == 0
            assert len(db.exec(select(Textbook)).all()) == 0
    finally:
        clean_engine.dispose()

    # 1) Fresh production seed with optional demo catalog (seed_demo_data=True, allow_demo_auth=False)
    #    and strict FK enforcement must succeed without creating student_a or orphaned notes.
    fresh_engine = _make_fk_engine(tmp_path / "fresh_prod.db")
    try:
        monkeypatch.setattr(database_mod, "engine", fresh_engine)
        monkeypatch.setattr(init_db, "engine", fresh_engine)
        monkeypatch.setattr(settings, "seed_demo_data", True)
        monkeypatch.setattr(settings, "allow_demo_auth", False)
        monkeypatch.setattr(settings, "app_mode", "production")
        monkeypatch.delenv("ORRERY_ADMIN_PASSWORD", raising=False)

        init_db.seed_all()

        with Session(fresh_engine) as db:
            assert db.get(User, "student_a") is None
            assert len(db.exec(select(StudyNote)).all()) == 0
            teacher = db.get(User, "teacher_1")
            assert teacher is not None
            assert not verify_password("123456", teacher.password_hash)
    finally:
        fresh_engine.dispose()

    # 2) Upgrading an existing demo DB (all 123456) to clean production (seed_demo_data=False, allow_demo_auth=False)
    #    must still rotate every default demo password and honor ORRERY_ADMIN_PASSWORD.
    upgrade_engine = _make_fk_engine(tmp_path / "upgrade_prod.db")
    try:
        monkeypatch.setattr(database_mod, "engine", upgrade_engine)
        monkeypatch.setattr(init_db, "engine", upgrade_engine)
        monkeypatch.setattr(settings, "seed_demo_data", True)
        monkeypatch.setattr(settings, "allow_demo_auth", True)
        monkeypatch.setattr(settings, "app_mode", "local")
        init_db.seed_all()

        with Session(upgrade_engine) as db:
            for uid in ("teacher_1", "student_a", "student_b", "student_c"):
                u = db.get(User, uid)
                assert u is not None and verify_password("123456", u.password_hash)

        monkeypatch.setattr(settings, "seed_demo_data", False)
        monkeypatch.setattr(settings, "allow_demo_auth", False)
        monkeypatch.setattr(settings, "app_mode", "production")
        monkeypatch.setenv("ORRERY_ADMIN_PASSWORD", "StrongAdminPass!2026")
        init_db.seed_all()

        with Session(upgrade_engine) as db:
            teacher = db.get(User, "teacher_1")
            assert teacher is not None
            assert verify_password("StrongAdminPass!2026", teacher.password_hash)
            assert not verify_password("123456", teacher.password_hash)
            for uid in ("student_a", "student_b", "student_c"):
                u = db.get(User, uid)
                assert u is not None
                assert not verify_password("123456", u.password_hash)
    finally:
        upgrade_engine.dispose()


def test_compose_and_caddy_production_invariants():
    from pathlib import Path

    root = Path(__file__).resolve().parents[2]
    compose = (root / "docker-compose.yml").read_text(encoding="utf-8")
    caddy = (root / "deploy" / "Caddyfile").read_text(encoding="utf-8")
    deploy_sh = (root / "deploy" / "deploy.sh").read_text(encoding="utf-8")

    # Backend must receive ORRERY_ADMIN_PASSWORD and UVICORN_WORKERS; web must require SITE_ADDRESS (no :80 fallback)
    assert "ORRERY_ADMIN_PASSWORD: ${ORRERY_ADMIN_PASSWORD:-}" in compose
    assert "UVICORN_WORKERS: ${UVICORN_WORKERS:-2}" in compose
    assert "${SITE_ADDRESS:?" in compose
    assert "${SITE_ADDRESS:-:80}" not in compose
    assert "{$SITE_ADDRESS}" in caddy
    assert "./deploy/downloads:/app/desktop/dist:ro" in compose
    assert "handle /downloads/*" in caddy
    assert "handle /assets/*" in caddy
    assert "{$SITE_ADDRESS::80}" not in caddy
    assert ":80$" in deploy_sh


