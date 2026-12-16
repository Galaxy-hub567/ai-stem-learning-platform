"""
Orrery 便携桌面启动器（单进程正式运行模式）

特性：
1. 默认在软件同级 `OrreryData/` 目录保存全部个人数据（SQLite 数据库、个人知识库、上传文件、导出备份、会话密钥），
   整包拷贝至 U 盘或其他电脑可直接带走，不占用 C 盘。
2. 同进程内自动拉起：
   - FastAPI 后端 + 生产构建静态前端（frontend/dist）
   - 后台异步任务工作线程（错题巩固卷生成、简答题评分、讲义生成）
3. 自动检测 Edge / Chrome 并以无地址栏独立应用窗口（--app）打开 Orrery；
   在软件右上角「服务器与数据模式」中也可随时一键切换至云端正式服务器。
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

ROOT_DIR = Path(__file__).resolve().parent
BACKEND_DIR = ROOT_DIR / "backend"
FRONTEND_DIST = ROOT_DIR / "frontend" / "dist"
DEFAULT_DATA_DIR = ROOT_DIR / "OrreryData"


def _pick_port(preferred: int = 18420) -> int:
    for port in [preferred, 8000, *range(18421, 18450)]:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            if s.connect_ex(("127.0.0.1", port)) != 0:
                return port
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _open_app_window(url: str) -> None:
    """Prefer clean chromeless Edge/Chrome App Window on Windows; fallback to default browser."""
    if os.name == "nt":
        candidates = [
            shutil.which("msedge"),
            r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
            r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
            shutil.which("chrome"),
            r"C:\Program Files\Google\Chrome\Application\chrome.exe",
            r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
        ]
        for exe in candidates:
            if exe and Path(exe).is_file():
                try:
                    subprocess.Popen(
                        [str(exe), f"--app={url}", "--window-size=1380,880"],
                        stdout=subprocess.DEVNULL,
                        stderr=subprocess.DEVNULL,
                    )
                    return
                except OSError:
                    continue
    webbrowser.open(url)


def _wait_and_open(url: str, stop_event: threading.Event) -> None:
    health_url = f"{url}/api/health"
    for _ in range(80):
        if stop_event.is_set():
            return
        try:
            with urllib.request.urlopen(health_url, timeout=1.5) as resp:
                if resp.status == 200:
                    _open_app_window(url)
                    return
        except Exception:
            time.sleep(0.25)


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

    os.environ.setdefault("ORRERY_DATA_DIR", str(data_dir))
    os.environ.setdefault("APP_MODE", "local")
    os.environ.setdefault("ALLOW_DEMO_AUTH", "true")
    os.environ.setdefault("MAX_UPLOAD_MB", "0")
    os.environ.setdefault("SERVE_FRONTEND", "true")
    os.environ.setdefault("FRONTEND_DIST_DIR", str(FRONTEND_DIST))

    if not (FRONTEND_DIST / "index.html").is_file():
        print("[!] 未找到前端生产产物 frontend/dist/index.html，请先在 frontend/ 执行 npm run build。")
        sys.exit(1)

    # Ensure backend package is importable regardless of current working directory
    if str(BACKEND_DIR) not in sys.path:
        sys.path.insert(0, str(BACKEND_DIR))
    os.chdir(BACKEND_DIR)

    port = int(os.environ.get("ORRERY_PORT") or _pick_port(18420))
    url = f"http://127.0.0.1:{port}"
    print("=" * 62)
    print("  Orrery 正式便携版正在启动")
    print(f"  访问地址：{url}")
    print(f"  数据目录：{data_dir}")
    print("  提示：在软件内「服务器与数据模式」可随时切换至云端正式服务器")
    print("  按 Ctrl+C 可安全关闭软件并保存全部数据")
    print("=" * 62)

    # Initialize SQLite schema & curriculum seed data inside portable OrreryData
    import init_db
    init_db.seed_all()

    stop_event = threading.Event()
    threading.Thread(target=_run_background_worker, args=(stop_event,), daemon=True).start()
    if os.environ.get("ORRERY_NO_BROWSER") != "1":
        threading.Thread(target=_wait_and_open, args=(url, stop_event), daemon=True).start()

    import uvicorn
    try:
        uvicorn.run("app.main:app", host="127.0.0.1", port=port, log_level="warning")
    finally:
        stop_event.set()


if __name__ == "__main__":
    main()
