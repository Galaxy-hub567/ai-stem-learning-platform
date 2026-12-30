"""
Orrery 正式桌面软件启动器（零黑框独立窗口 · 便携数据目录 · 自动清理后台）

特性：
1. 默认零预设演示数据（SEED_DEMO_DATA=false）+ 独立账号登录（ALLOW_DEMO_AUTH=false），
   首次打开即呈现高清艺术欢迎引导页，所有数据保存在软件同级 `OrreryData/` 中（D 盘便携，不占 C 盘）。
2. 支持由 `pythonw.exe` 无控制台静默启动：零黑色 CMD 框，日志写入 `OrreryData/orrery.log`。
3. 0.2 秒内立即弹出棉纸质感启动页并置顶独立应用窗口（专属 `--user-data-dir=OrreryData/app_profile`），
   后端与嵌入式异步任务线程就绪后丝滑切入 Orrery 主界面；关闭软件窗口时自动安全关闭后台服务。
"""
from __future__ import annotations

import json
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

ROOT_DIR = Path(__file__).resolve().parent
FROZEN = getattr(sys, "frozen", False)
BACKEND_DIR = ROOT_DIR if FROZEN else ROOT_DIR / "backend"
FRONTEND_DIST = ROOT_DIR / "frontend" / "dist"
DEFAULT_DATA_DIR = (
    Path(os.environ.get("APPDATA") or Path.home()) / "Orrery"
    if FROZEN else ROOT_DIR / "OrreryData"
)


def _configure_stdio(data_dir: Path) -> None:
    """Guarantee safe UTF-8 logging both in terminal mode and windowless pythonw.exe mode."""
    log_path = data_dir / "orrery.log"
    if sys.stdout is None or sys.stderr is None:
        log_file = open(log_path, "a", encoding="utf-8", buffering=1, errors="replace")
        if sys.stdout is None:
            sys.stdout = log_file
        if sys.stderr is None:
            sys.stderr = log_file
    for stream in (sys.stdout, sys.stderr):
        try:
            if hasattr(stream, "reconfigure"):
                stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass


def _pick_port(preferred: int = 18420) -> int:
    for port in [preferred, *range(18421, 18450)]:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            if s.connect_ex(("127.0.0.1", port)) != 0:
                return port
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _is_lockfile_held(profile_dir: Path) -> bool:
    """Return True strictly when Windows reports ERROR_SHARING_VIOLATION (32) on Chromium's lockfile."""
    lockfile = profile_dir / "lockfile"
    if not lockfile.exists():
        return False
    if os.name == "nt":
        try:
            fd = os.open(str(lockfile), os.O_RDWR)
            os.close(fd)
            return False
        except OSError as exc:
            return getattr(exc, "winerror", None) == 32
    return False


def _focus_existing_orrery_window() -> bool:
    """Bring an already-open Orrery desktop window to foreground on Windows."""
    if os.name != "nt":
        return False
    try:
        import ctypes
        from ctypes import wintypes

        user32 = ctypes.windll.user32
        found_hwnd = None

        @ctypes.WINFUNCTYPE(ctypes.c_bool, wintypes.HWND, wintypes.LPARAM)
        def _enum_cb(hwnd, _lparam):
            nonlocal found_hwnd
            if not user32.IsWindowVisible(hwnd):
                return True
            length = user32.GetWindowTextLengthW(hwnd)
            if length <= 0:
                return True
            buf = ctypes.create_unicode_buffer(length + 1)
            user32.GetWindowTextW(hwnd, buf, length + 1)
            title = buf.value
            if "Orrery" in title and "Antigravity" not in title:
                found_hwnd = int(hwnd)
                return False
            return True

        user32.EnumWindows(_enum_cb, 0)
        if found_hwnd:
            SW_RESTORE = 9
            user32.ShowWindow(found_hwnd, SW_RESTORE)
            user32.SetForegroundWindow(found_hwnd)
            return True
    except Exception:
        pass
    return False


def _find_running_instance(data_dir: Path, preferred: int = 18420) -> str | None:
    """If Orrery is already running for this same data_dir, reuse it instead of spawning a duplicate."""
    target_norm = os.path.normcase(str(data_dir.resolve()))
    for port in [preferred, *range(18421, 18430)]:
        url = f"http://127.0.0.1:{port}"
        try:
            local_http = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            with local_http.open(f"{url}/api/health", timeout=0.6) as resp:
                if resp.status != 200:
                    continue
                payload = json.loads(resp.read().decode("utf-8"))
                running_dir = payload.get("portable_data_dir") or ""
                if payload.get("app") == "Orrery" and running_dir:
                    if os.path.normcase(str(Path(running_dir).resolve())) == target_norm:
                        return url
        except Exception:
            continue
    return None


def _write_splash_html(data_dir: Path, target_url: str) -> Path:
    """Write a calm Archival Paper instant splash page that hands off smoothly once FastAPI is ready."""
    splash_path = data_dir / "splash.html"
    html = f"""<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Orrery</title>
<style>
  html, body {{
    margin: 0; height: 100%; background: #F6F1E7; color: #181614;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
    display: flex; align-items: center; justify-content: center; overflow: hidden;
  }}
  .wrap {{ text-align: center; animation: fade .35s ease; }}
  .ring {{
    width: 64px; height: 64px; margin: 0 auto 22px;
    animation: spin 6s linear infinite;
  }}
  h1 {{
    margin: 0 0 8px; font-family: Georgia, "Noto Serif SC", "Songti SC", serif;
    font-size: 26px; font-weight: 600; letter-spacing: -0.02em;
  }}
  p {{ margin: 0; font-size: 13.5px; color: #6E685F; letter-spacing: 0.02em; }}
  @keyframes spin {{ from {{ transform: rotate(0deg); }} to {{ transform: rotate(360deg); }} }}
  @keyframes fade {{ from {{ opacity: 0; transform: translateY(6px); }} to {{ opacity: 1; transform: translateY(0); }} }}
</style>
</head>
<body>
  <div class="wrap">
    <svg class="ring" viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg">
      <circle cx="32" cy="32" r="24" stroke="#2C7A7B" stroke-width="2.2" stroke-dasharray="104 46" />
      <ellipse cx="32" cy="32" rx="25" ry="11" transform="rotate(-35 32 32)" stroke="#C85A32" stroke-width="2.4" />
      <circle cx="46" cy="18" r="4.5" fill="#D99B38" />
      <circle cx="32" cy="32" r="4" fill="#181614" />
    </svg>
    <h1>Orrery</h1>
    <p id="status">正在唤醒本地科学书房…</p>
  </div>
  <script>
    (function probe() {{
      var img = new Image();
      img.onload = function() {{ window.location.replace({json.dumps(target_url + "/")}); }};
      img.onerror = function() {{ setTimeout(probe, 220); }};
      img.src = {json.dumps(target_url + "/icon-192.png")} + "?_=" + Date.now();
    }})();
  </script>
</body>
</html>
"""
    splash_path.write_text(html, encoding="utf-8")
    return splash_path


def _find_chromium_browser() -> str | None:
    if os.name == "nt":
        candidates = [
            r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
            r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
            r"C:\Program Files\Google\Chrome\Application\chrome.exe",
            r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
            shutil.which("msedge"),
            shutil.which("chrome"),
        ]
        for exe in candidates:
            if exe and Path(exe).is_file():
                return str(exe)
    return None


def _launch_desktop_window(target_uri: str, profile_dir: Path) -> subprocess.Popen | None:
    """Launch a dedicated foreground desktop app window with its own isolated profile directory."""
    exe = _find_chromium_browser()
    if exe:
        profile_dir.mkdir(parents=True, exist_ok=True)
        flags = [
            exe,
            f"--user-data-dir={profile_dir}",
            f"--app={target_uri}",
            "--window-size=1380,880",
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-background-mode",
            "--disable-features=msEdgeFRE,msEdgeAccountConsistency",
        ]
        try:
            creation_flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
            return subprocess.Popen(
                flags,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                creationflags=creation_flags,
            )
        except OSError:
            pass
    webbrowser.open(target_uri)
    return None


def _run_background_worker(stop_event: threading.Event) -> None:
    """Embedded async worker using the official worker_handlers queue cleanly until shutdown."""
    try:
        from sqlmodel import Session
        from app.database import engine
        from app.worker_handlers import process_next_task, recover_interrupted_tasks
    except Exception as exc:
        print(f"[worker] 启动失败：{exc}", flush=True)
        return

    try:
        with Session(engine) as session:
            recovered = recover_interrupted_tasks(session)
            if recovered:
                print(f"[worker] 已清理 {recovered} 条中断的遗留任务。", flush=True)
    except Exception as exc:
        print(f"[worker] 启动恢复异常：{exc}", flush=True)

    while not stop_event.is_set():
        ran = False
        try:
            with Session(engine) as session:
                task = process_next_task(session)
                if task is not None:
                    ran = True
                    print(f"[worker] task={task.id} type={task.task_type} -> {task.status}", flush=True)
        except Exception as exc:
            print(f"[worker] 任务处理异常：{exc}", flush=True)
        if not ran:
            stop_event.wait(1.2)


def main() -> None:
    data_dir = Path(os.environ.get("ORRERY_DATA_DIR") or DEFAULT_DATA_DIR).resolve()
    data_dir.mkdir(parents=True, exist_ok=True)
    _configure_stdio(data_dir)

    no_browser = os.environ.get("ORRERY_NO_BROWSER") == "1"

    # Single-instance desktop UX: if Orrery is already running for this data_dir, bring it to foreground!
    if not os.environ.get("ORRERY_PORT") and not no_browser:
        existing_url = _find_running_instance(data_dir)
        if existing_url:
            print(f"[✓] 检测到 Orrery 已在运行（{existing_url}），正在唤醒窗口…", flush=True)
            if not _focus_existing_orrery_window():
                existing_port = existing_url.rsplit(":", 1)[-1]
                _launch_desktop_window(existing_url, data_dir / f"app_profile_{existing_port}")
            return

    if not (FRONTEND_DIST / "index.html").is_file():
        print("[!] 未找到前端生产产物 frontend/dist/index.html，请先在 frontend/ 执行 npm run build。", flush=True)
        sys.exit(1)

    os.environ.setdefault("ORRERY_DATA_DIR", str(data_dir))
    os.environ.setdefault("APP_MODE", "local")
    os.environ.setdefault("ALLOW_DEMO_AUTH", "false")
    os.environ.setdefault("SEED_DEMO_DATA", "false")
    os.environ.setdefault("SEED_PUBLIC_CATALOG", "true")
    os.environ.setdefault("MAX_UPLOAD_MB", "0")
    os.environ.setdefault("SERVE_FRONTEND", "true")
    os.environ.setdefault("FRONTEND_DIST_DIR", str(FRONTEND_DIST))

    port = int(os.environ.get("ORRERY_PORT") or _pick_port(18420))
    url = f"http://127.0.0.1:{port}"
    profile_dir = data_dir / f"app_profile_{port}"

    # Open the dedicated foreground app window IMMEDIATELY (<0.2s) on the Archival Paper splash screen!
    browser_proc: subprocess.Popen | None = None
    if not no_browser:
        splash_uri = _write_splash_html(data_dir, url).as_uri()
        browser_proc = _launch_desktop_window(splash_uri, profile_dir)

    if str(BACKEND_DIR) not in sys.path:
        sys.path.insert(0, str(BACKEND_DIR))
    os.chdir(BACKEND_DIR)

    print(f"[*] Orrery 启动中：{url}（数据目录：{data_dir}）", flush=True)

    import init_db
    init_db.seed_all()

    stop_event = threading.Event()
    threading.Thread(target=_run_background_worker, args=(stop_event,), daemon=True).start()

    import uvicorn
    from app.main import app as fastapi_app

    config = uvicorn.Config(
        fastapi_app,
        host="127.0.0.1",
        port=port,
        log_config=None,
        access_log=False,
    )
    server = uvicorn.Server(config)

    if browser_proc is not None:
        # Run server in background thread; poll both browser PID and THIS instance's profile lockfile.
        server_thread = threading.Thread(target=server.run, daemon=True)
        server_thread.start()
        saw_lock = False
        try:
            while server_thread.is_alive():
                held = _is_lockfile_held(profile_dir)
                if held:
                    saw_lock = True
                if browser_proc.poll() is not None:
                    if not held:
                        break
                elif saw_lock and not held:
                    break
                time.sleep(0.5)
        except KeyboardInterrupt:
            pass
        finally:
            print("[*] 软件窗口已关闭，正在安全保存并退出本地服务…", flush=True)
            server.should_exit = True
            stop_event.set()
            server_thread.join(timeout=5)
    else:
        try:
            server.run()
        finally:
            stop_event.set()


if __name__ == "__main__":
    if FROZEN and sys.argv[1:] == ["--cloud"]:
        webbrowser.open("https://orrerylab.vip/")
        raise SystemExit(0)
    if FROZEN and len(sys.argv) >= 3 and sys.argv[1] == "--orrery-ocr-worker":
        from app.services.ocr_worker import main as run_ocr_worker

        result_file = Path(sys.argv[2])
        del sys.argv[1:3]
        with result_file.open("w", encoding="utf-8") as output:
            from contextlib import redirect_stdout

            with redirect_stdout(output):
                raise SystemExit(run_ocr_worker())
    main()
