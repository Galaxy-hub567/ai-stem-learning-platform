"""Private subprocess entry point for run.mjs. Never load a developer's dotenv."""
from pathlib import Path
import os
import sys
import threading

from pydantic_settings import DotEnvSettingsSource

BACKEND = Path(__file__).resolve().parents[2] / "backend"
sys.path.insert(0, str(BACKEND))
role, temp, guests = sys.argv[1:]
root = Path(temp).resolve()
db = root / "acceptance.sqlite"
if root != Path.cwd() or not (root / ".e2e").is_file() or role not in ("api", "worker"):
    raise RuntimeError("Run through tests/e2e/run.mjs")

# Settings() declares two absolute dotenv files. Override only its dotenv source
# before the first app import. The launcher also passes an allowlisted environment.
DotEnvSettingsSource._read_env_files = lambda self: {}
os.environ.update(
    DATABASE_URL=f"sqlite:///{db.as_posix()}",
    ORRERY_DATA_DIR=str(root),
    DOWNLOADS_DIR=str(root / "downloads"),
    APP_MODE="local",
    APP_PORT="18527",
    ALLOW_GUEST_LOGIN=guests,
    ALLOW_DEMO_AUTH="false",
    LLM_PROVIDER="openai",
    LLM_BASE_URL="http://127.0.0.1:18528/v1",
    LLM_MODEL="synthetic",
    LLM_API_KEY="synthetic",
    LLM_TIMEOUT="5",
)


def guard_isolation(event, args):
    if event == "open" and isinstance(args[0], str) and Path(args[0]).name == ".env":
        raise RuntimeError("No dotenv files allowed")
    if event == "socket.connect" and isinstance(args[1], tuple):
        # Windows asyncio also establishes a private loopback socket pair.
        if args[1][0] not in ("127.0.0.1", "::1"):
            raise RuntimeError("Unexpected outbound connection")


sys.addaudithook(guard_isolation)
from app import config, database
from app.models import ProvinceProfile
from sqlmodel import Session

for module in (config, database):
    if not Path(module.__file__).resolve().is_relative_to(BACKEND):
        raise RuntimeError("Wrong worktree")
if (Path(database.engine.url.database).resolve() != db
        or config.settings.llm_base_url != os.environ["LLM_BASE_URL"]
        or config.settings.data_root_path != root):
    raise RuntimeError("Isolation check failed")

if role == "api":
    import uvicorn
    from app import main

    database.create_db_and_tables()
    with Session(database.engine) as session:
        for code, name in [("ALL", "全国通用"), ("GD", "广东")]:
            if not session.get(ProvinceProfile, code):
                session.add(ProvinceProfile(code=code, name=name, exam_mode="合成考区", textbook_version="合成教材"))
        session.commit()
    server = uvicorn.Server(uvicorn.Config(main.app, host="127.0.0.1", port=18527, log_level="error"))
    entry = main
else:
    import worker as entry

if not Path(entry.__file__).resolve().is_relative_to(BACKEND):
    raise RuntimeError("Wrong entry point")


def stop_on_eof():
    # An EOF also arrives when the parent dies. Signal the actual interpreter,
    # including when launched via the Windows venv redirector.
    os.read(sys.stdin.fileno(), 1)
    if role == "api":
        server.should_exit = True
    else:
        entry._SHOULD_STOP = True


# On Windows, a blocking CRT read on stdin can stall NumPy's native loader.
# Load it before starting the test supervisor's pipe reader in either process.
if sys.platform == "win32":
    import numpy  # noqa: F401

threading.Thread(target=stop_on_eof, daemon=True).start()
print("E2E_IMPORT_OK", flush=True)
if role == "api":
    server.run()
else:
    entry.main(poll_interval=0.15)
