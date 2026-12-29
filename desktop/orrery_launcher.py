"""Orrery 轻量单进程桌面启动器（无需 WebView2/Tauri，体积 < 100 MB）。

核心原理：
1. 单进程内同时启动 Orrery FastAPI 后端与 frontend/dist 静态文件（同源端口 8765，无跨域）；
2. 自动拉起系统自带 Microsoft Edge 的 `--app` 应用窗口（无地址栏），无 Edge 时回退默认浏览器；
3. 数据落在 `%APPDATA%\\Orrery\\orrery.db`，安装路径含中文/空格也不受影响；
4. 默认同时监听局域网（0.0.0.0），同 WiFi 下手机浏览器打开 `http://<本机IP>:8765` 即可直连；
   设环境变量 `ORRERY_LAN=0` 可切换为仅本机访问；
5. 通过 `/api/desktop/beat` 心跳看门狗（90 秒无心跳自动收摊）避免 Edge 进程转交导致的误退出；
6. 支持 `ORRERY_SMOKE=1` 自动化自检模式（验证 /api/health、首页与 SPA 路由回退）。
"""
from __future__ import annotations

import os
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.request
import webbrowser
from pathlib import Path

APP_NAME = "Orrery"


def exe_dir() -> Path:
    if getattr(sys, "frozen", False):
        return Path(sys.executable).resolve().parent
    return Path(__file__).resolve().parent.parent


def bundle_dir() -> Path:
    return Path(getattr(sys, "_MEIPASS", exe_dir()))


def data_dir() -> Path:
    base = Path(os.environ.get("APPDATA") or Path.home()) / APP_NAME
    base.mkdir(parents=True, exist_ok=True)
    return base


def web_dir() -> Path:
    if getattr(sys, "frozen", False):
        return bundle_dir() / "web"
    return exe_dir() / "frontend" / "dist"


def log(msg: str) -> None:
    line = f"[{time.strftime('%H:%M:%S')}] {msg}"
    try:
        with open(data_dir() / "launcher.log", "a", encoding="utf-8") as f:
            f.write(line + "\n")
    except OSError:
        pass


def load_env_file(p: Path) -> None:
    if not p.exists():
        return
    try:
        for raw in p.read_text(encoding="utf-8").splitlines():
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            os.environ.setdefault(k.strip(), v.strip())
    except OSError:
        pass


def prepare_env() -> None:
    db_path = data_dir() / "orrery.db"
    os.environ.setdefault("DATABASE_URL", f"sqlite:///{db_path.as_posix()}")
    os.environ.setdefault("ORRERY_MODE", "portable")
    load_env_file(data_dir() / ".env")
    load_env_file(exe_dir() / ".env")


def lan_ip() -> str | None:
    for host in ("10.255.255.255", "192.168.255.255", "8.8.8.8"):
        try:
            with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
                s.settimeout(0.3)
                s.connect((host, 53))
                ip = s.getsockname()[0]
                if ip and not ip.startswith("127."):
                    return ip
        except OSError:
            continue
    return None


def free_port(prefer: int = 8765) -> int:
    for port in (prefer, 0):
        with socket.socket() as s:
            try:
                s.bind(("127.0.0.1", port))
                return s.getsockname()[1]
            except OSError:
                continue
    raise RuntimeError("找不到可用本地端口")


def build_app():
    if getattr(sys, "frozen", False):
        sys.path.insert(0, str(bundle_dir()))
    else:
        sys.path.insert(0, str(exe_dir() / "backend"))

    from fastapi.responses import FileResponse
    from fastapi.staticfiles import StaticFiles
    from sqlmodel import Session, select
    from app.database import create_db_and_tables, engine
    from app.models import ProvinceProfile
    from app.main import app

    # Ensure fresh desktop SQLite database is seeded with 32 provinces, quizzes, textbooks & resources
    create_db_and_tables()
    with Session(engine) as s:
        has_prov = s.exec(select(ProvinceProfile.code).limit(1)).first()
    if not has_prov:
        log("首次运行，正在初始化 32 省考情、课本与示范题库…")
        import init_db
        init_db.seed_all()
        log("数据库初始化完成")

    web = web_dir()
    if not web.exists():
        raise RuntimeError(f"找不到前端构建产物：{web}，请先在 frontend 目录执行 npm run build")

    assets = web / "assets"
    if assets.exists():
        app.mount("/assets", StaticFiles(directory=str(assets)), name="orrery-assets")

    index = web / "index.html"
    app.state.last_desktop_beat = time.time()
    app.state.beat_seen = False

    @app.get("/api/desktop/beat", include_in_schema=False)
    def desktop_beat():
        app.state.beat_seen = True
        app.state.last_desktop_beat = time.time()
        return {"ok": True}

    @app.get("/{full_path:path}", include_in_schema=False)
    def spa_fallback(full_path: str):
        if full_path.startswith("api/"):
            from fastapi import HTTPException
            raise HTTPException(status_code=404, detail="Not Found")
        target = web / full_path
        if full_path and target.is_file():
            return FileResponse(str(target))
        return FileResponse(str(index))

    return app


def wait_until_up(port: int, timeout: float = 20.0) -> bool:
    deadline = time.time() + timeout
    while time.time() < deadline:
        with socket.socket() as s:
            s.settimeout(0.4)
            if s.connect_ex(("127.0.0.1", port)) == 0:
                return True
        time.sleep(0.2)
    return False


def find_edge() -> str | None:
    candidates = [
        Path(os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")) / "Microsoft/Edge/Application/msedge.exe",
        Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / "Microsoft/Edge/Application/msedge.exe",
        Path(os.environ.get("LOCALAPPDATA", "")) / "Microsoft/Edge/Application/msedge.exe",
    ]
    for p in candidates:
        if p.is_file():
            return str(p)
    return shutil.which("msedge")


def open_app_window(url: str) -> subprocess.Popen | None:
    edge = find_edge()
    if edge:
        profile_dir = data_dir() / "edge-profile"
        profile_dir.mkdir(parents=True, exist_ok=True)
        try:
            return subprocess.Popen(
                [
                    edge,
                    f"--app={url}",
                    f"--user-data-dir={profile_dir}",
                    "--window-size=1280,820",
                ],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
        except OSError as exc:
            log(f"拉起 Edge 窗口失败，回退默认浏览器：{exc}")
    webbrowser.open(url)
    return None


def is_orrery_already_running(port: int) -> bool:
    try:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(f"http://127.0.0.1:{port}/api/health", timeout=1.5) as resp:
            if resp.status == 200:
                body = resp.read().decode("utf-8", errors="ignore")
                return '"app":"Orrery"' in body or '"app": "Orrery"' in body
    except Exception:
        return False
    return False


def run_smoke(port: int) -> int:
    base = f"http://127.0.0.1:{port}"
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    checks = [
        ("health", f"{base}/api/health", "ok"),
        ("provinces", f"{base}/api/provinces", "GD"),
        ("gallery", f"{base}/api/shares/gallery", "["),
        ("index", f"{base}/", "Orrery"),
        ("spa-fallback", f"{base}/exams", "<div id=\"root\">"),
    ]
    ok_all = True
    lines: list[str] = []
    for name, url, needle in checks:
        try:
            with opener.open(url, timeout=5) as resp:
                body = resp.read().decode("utf-8", errors="ignore")
                passed = resp.status == 200 and needle in body
                line = f"{name} {resp.status} {passed}"
                print(line)
                lines.append(line)
                if not passed:
                    ok_all = False
        except Exception as exc:
            line = f"{name} ERROR {exc}"
            print(line)
            lines.append(line)
            ok_all = False
    # Also verify one-click guest login works against the seeded desktop database
    try:
        req = urllib.request.Request(
            f"{base}/api/auth/guest",
            data=b'{"province_code":"GD","grade":"\xe9\xab\x98\xe4\xb8\x89"}',
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with opener.open(req, timeout=5) as resp:
            body = resp.read().decode("utf-8", errors="ignore")
            passed = resp.status == 201 and "access_token" in body
            line = f"guest-login {resp.status} {passed}"
            print(line)
            lines.append(line)
            if not passed:
                ok_all = False
    except Exception as exc:
        line = f"guest-login ERROR {exc}"
        print(line)
        lines.append(line)
        ok_all = False
    smoke_out = os.environ.get("ORRERY_SMOKE_OUT", "").strip()
    if smoke_out:
        try:
            Path(smoke_out).write_text("\n".join(lines) + f"\nALL_OK={ok_all}\n", encoding="utf-8")
        except OSError:
            pass
    return 0 if ok_all else 1


def main() -> int:
    if sys.stdout is None or sys.stderr is None:
        try:
            log_stream = open(data_dir() / "server.log", "a", encoding="utf-8", buffering=1)
        except OSError:
            log_stream = open(os.devnull, "w", encoding="utf-8")
        if sys.stdout is None:
            sys.stdout = log_stream
        if sys.stderr is None:
            sys.stderr = log_stream

    prepare_env()
    import uvicorn

    prefer_port = int(os.environ.get("ORRERY_PORT", "8765"))
    smoke_mode = os.environ.get("ORRERY_SMOKE", "").strip() == "1"
    if not smoke_mode and is_orrery_already_running(prefer_port):
        local_url = f"http://127.0.0.1:{prefer_port}"
        log(f"检测到本地 Orrery 服务已在运行，直接复用并打开窗口：{local_url}")
        open_app_window(local_url)
        return 0

    app = build_app()
    port = free_port(prefer_port)
    lan_on = os.environ.get("ORRERY_LAN", "1").strip() != "0"
    host = "0.0.0.0" if lan_on else "127.0.0.1"

    config = uvicorn.Config(app, host=host, port=port, log_level="warning", log_config=None)
    server = uvicorn.Server(config)
    t = threading.Thread(target=server.run, daemon=True)
    t.start()

    if not wait_until_up(port):
        log("后端服务启动超时")
        return 1

    if smoke_mode:
        # Verify worker imports cleanly inside frozen bundle as well
        from app.worker_handlers import process_next_task, recover_interrupted_tasks  # noqa: F401
        code = run_smoke(port)
        server.should_exit = True
        t.join(timeout=3)
        return code

    local_url = f"http://127.0.0.1:{port}"
    ip = lan_ip() if lan_on else None
    if ip:
        lan_url = f"http://{ip}:{port}"
        try:
            (data_dir() / "手机局域网访问地址.txt").write_text(
                f"同一 WiFi 下，手机浏览器打开：\n{lan_url}\n",
                encoding="utf-8",
            )
        except OSError:
            pass
        log(f"服务已启动：本机 {local_url} | 局域网 {lan_url}")
    else:
        log(f"服务已启动：本机 {local_url}")

    edge_proc = open_app_window(local_url)

    # Embedded async task worker thread so AI quiz generation & short-answer grading work in standalone desktop mode
    worker_stop = threading.Event()

    def _desktop_worker_loop() -> None:
        try:
            from sqlmodel import Session
            from app.database import engine
            from app.worker_handlers import process_next_task, recover_interrupted_tasks

            with Session(engine) as s:
                recover_interrupted_tasks(s)
            while not worker_stop.is_set():
                try:
                    with Session(engine) as s:
                        task = process_next_task(s)
                    if task is None:
                        worker_stop.wait(1.5)
                except Exception as exc:
                    log(f"桌面后台 Worker 异常：{exc}")
                    worker_stop.wait(3.0)
        except Exception as exc:
            log(f"桌面后台 Worker 启动失败：{exc}")

    worker_thread = threading.Thread(target=_desktop_worker_loop, name="orrery-desktop-worker", daemon=True)
    worker_thread.start()

    # Safe watchdog: NEVER exit while the Edge app window process is still alive (even if minimized or laptop sleeps).
    # Only auto-exit after the window process has exited AND no tab/phone heartbeat has arrived for 180s.
    idle_timeout = float(os.environ.get("ORRERY_IDLE_EXIT_SEC", "180"))
    try:
        while t.is_alive():
            time.sleep(2.0)
            window_still_open = edge_proc is not None and edge_proc.poll() is None
            if window_still_open:
                app.state.last_desktop_beat = time.time()
                continue
            if (
                idle_timeout > 0
                and getattr(app.state, "beat_seen", False)
                and (time.time() - getattr(app.state, "last_desktop_beat", time.time())) > idle_timeout
            ):
                log("检测到桌面窗口已关闭且 180 秒无活动连接，自动退出本地服务")
                worker_stop.set()
                server.should_exit = True
                break
    except KeyboardInterrupt:
        worker_stop.set()
        server.should_exit = True
    finally:
        worker_stop.set()
        t.join(timeout=3)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
