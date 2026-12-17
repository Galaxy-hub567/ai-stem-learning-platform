"""Set storage before importing app.database (some v6 tests open it at collection)."""
import os
from pathlib import Path
from tempfile import TemporaryDirectory

_storage = TemporaryDirectory(prefix="orrery-pytest-", ignore_cleanup_errors=True)
_root = Path(_storage.name)
os.environ.update(
    DATABASE_URL=f"sqlite:///{(_root / 'app.db').as_posix()}",
    VAULT_DIR=str(_root / "vaults"),
    UPLOAD_DIR=str(_root / "uploads"),
    EXPORT_DIR=str(_root / "exports"),
    ALLOW_DEMO_AUTH="true",
    SEED_DEMO_DATA="true",
    LLM_API_KEY="",
)

from app.database import engine
from init_db import seed_all

seed_all(engine)


def pytest_sessionfinish(session, exitstatus):
    engine.dispose()
    _storage.cleanup()
