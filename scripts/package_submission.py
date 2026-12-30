"""
《人工智能基础 A》综合大作业（选题 F）干净源码交付打包与合规自检脚本。

严格对标指导书第五节「交付清单」要求：
1. 打包完整源代码、依赖清单、运行与模型配置说明、无隐私示例数据、数据库初始化脚本、测试与评估记录；
2. 强制剔除模型权重、虚拟环境（.venv）、前端依赖（node_modules）、构建产物（dist/build/exe/dll）、
   运行时数据库与上传/导出文件（*.db, OrreryData, uploads/*, exports/*）以及本地密钥（.env）；
3. 自动扫描包内全部文本文件，防止真实 API Key / Token / 私密配置混入；
4. 校验最终 ZIP 压缩包体积严格小于 100 MB（实际纯源码包通常 < 10 MB），并输出清单摘要。

用法：
    .\\backend\\.venv\\Scripts\\python.exe scripts\\package_submission.py
    .\\backend\\.venv\\Scripts\\python.exe scripts\\package_submission.py --out submission\\选题F-源码交付包.zip
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
import zipfile
from datetime import datetime
from pathlib import Path

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

PROJECT_ROOT = Path(__file__).resolve().parents[1]
MAX_ZIP_BYTES = 100 * 1024 * 1024  # 100 MB course hard limit

EXCLUDED_DIR_NAMES = {
    ".git",
    ".venv",
    "venv",
    "__pycache__",
    ".pytest_cache",
    ".mypy_cache",
    ".ruff_cache",
    "node_modules",
    ".vite",
    ".vscode",
    ".idea",
    "OrreryData",
    "backups",
    "logs",
    "submission",
}

# Relative POSIX directory prefixes to exclude from clean source package
EXCLUDED_REL_PREFIXES = (
    "frontend/dist/",
    "data/vaults/",
    "backend/data/vaults/",
    "deploy/downloads/",
    "desktop/build/",
    "desktop/dist/",
    "desktop/dist-lite/",
    "desktop/dist-full/",
    "desktop/src-tauri/target/",
    "desktop/windows-native/vendor/",
    "desktop/windows-native/stage/",
    "desktop/windows-native/portable_stage/",
)

EXCLUDED_EXACT_REL_PATHS = {
    ".env",
    "backend/.env",
    ".orrery_secret_key",
    ".zhixu_oauth_host_id",
    "desktop/windows-native/payload.zip",
    # Course guide handout & internal draft Word files (not project source; formal 实验报告 is auto-kept if added)
    "人工智能-大作业-选题F精简版.docx",
    "选题F-技术架构与两人分工方案.docx",
    "选题F-技术架构与分工方案_正式版.docx",
    "选题F-方案与分工.pdf",
    "docs/community-launch-kit.md",
}

FORBIDDEN_EXTENSIONS = {
    ".pyc",
    ".pyo",
    ".pyd",
    ".db",
    ".db-shm",
    ".db-wal",
    ".sqlite",
    ".sqlite3",
    ".log",
    ".exe",
    ".msi",
    ".dll",
    ".so",
    ".dylib",
    ".pkg",
    ".pyz",
    ".onnx",
    ".ort",
    ".pt",
    ".pth",
    ".safetensors",
    ".gguf",
    ".bin",
}

ALLOWED_ENV_TEMPLATES = {".env.example", ".env.production.example"}

# High-confidence secret patterns (catches real OpenAI/DeepSeek/Google/PEM keys, ignores hyphenated mock test labels)
SECRET_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    (
        "OpenAI / DeepSeek / Moonshot sk-* API Key",
        re.compile(r"\bsk-(?!your|test|demo|mock|fake)(?:(?:proj|svcacct)-[A-Za-z0-9_\-]{24,}|[A-Za-z0-9]{24,})\b"),
    ),
    ("Google AIza* API Key", re.compile(r"\bAIza[0-9A-Za-z_\-]{30,}\b")),
    ("Private PEM Key", re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----")),
]

TEXT_SCAN_EXTENSIONS = {
    ".py",
    ".ts",
    ".tsx",
    ".js",
    ".mjs",
    ".json",
    ".md",
    ".txt",
    ".csv",
    ".yml",
    ".yaml",
    ".toml",
    ".ini",
    ".ps1",
    ".sh",
    ".bat",
    ".example",
}

REQUIRED_DELIVERABLES = [
    ("后端入口与路由源码", "backend/app/main.py"),
    ("独立异步 Worker 进程", "backend/worker.py"),
    ("数据库初始化脚本", "backend/init_db.py"),
    ("Python 依赖清单", "backend/requirements.txt"),
    ("前端工程清单", "frontend/package.json"),
    ("前端主界面源码", "frontend/src/App.tsx"),
    ("运行与模型配置说明", "README.md"),
    ("环境变量配置模板", ".env.example"),
    ("示例数据（数学）", "sample_data/math_derivatives.md"),
    ("示例数据（物理）", "sample_data/physics_mechanics.md"),
    ("示例数据（化学）", "sample_data/chemistry_equilibrium.md"),
    ("三用户并发压测脚本", "tests/concurrency_stress.py"),
    ("三用户并发测试记录", "tests/concurrency_report.json"),
    ("模型出题评估脚本", "eval/run_eval.py"),
    ("模型人工评估标准", "eval/rubric_guide.md"),
]


def should_include(rel_posix: str, path: Path) -> bool:
    parts = rel_posix.split("/")

    if any(part in EXCLUDED_DIR_NAMES for part in parts[:-1]):
        return False
    if path.name.startswith("~$") or path.name in {".DS_Store", "Thumbs.db"}:
        return False
    if rel_posix in EXCLUDED_EXACT_REL_PATHS:
        return False
    if rel_posix.endswith("-submission.zip"):
        return False

    # Never pack real .env files; only allow explicit .example templates
    if (path.name == ".env" or path.name.startswith(".env.")) and path.name not in ALLOWED_ENV_TEMPLATES:
        return False

    for prefix in EXCLUDED_REL_PREFIXES:
        if rel_posix.startswith(prefix):
            return False

    # Keep only .gitkeep inside runtime uploads/ and exports/
    if rel_posix.startswith("uploads/") and rel_posix != "uploads/.gitkeep":
        return False
    if rel_posix.startswith("exports/") and rel_posix != "exports/.gitkeep":
        return False

    suffix = path.suffix.lower()
    if suffix in FORBIDDEN_EXTENSIONS:
        return False

    return True


def scan_for_secrets(rel_posix: str, path: Path) -> list[str]:
    suffix = path.suffix.lower()
    if suffix not in TEXT_SCAN_EXTENSIONS and path.name not in ALLOWED_ENV_TEMPLATES:
        return []
    if path.stat().st_size > 5 * 1024 * 1024:
        return []
    try:
        content = path.read_text(encoding="utf-8", errors="ignore")
    except OSError:
        return []

    findings: list[str] = []
    for label, pattern in SECRET_PATTERNS:
        if pattern.search(content):
            findings.append(f"{rel_posix}: 疑似包含真实密钥（{label}）")
    return findings


def collect_files(root: Path) -> list[tuple[str, Path]]:
    collected: list[tuple[str, Path]] = []
    excluded_prefix_dirs = {p.rstrip("/") for p in EXCLUDED_REL_PREFIXES}
    for dirpath, dirnames, filenames in os.walk(root):
        cur = Path(dirpath)
        rel_dir = "" if cur == root else cur.relative_to(root).as_posix()
        # Prune excluded directories in-place so .venv / node_modules / OrreryData are never traversed
        kept_dirs: list[str] = []
        for d in sorted(dirnames):
            if d in EXCLUDED_DIR_NAMES:
                continue
            child_rel = f"{rel_dir}/{d}" if rel_dir else d
            if child_rel in excluded_prefix_dirs:
                continue
            kept_dirs.append(d)
        dirnames[:] = kept_dirs

        for fname in sorted(filenames):
            p = cur / fname
            rel_posix = f"{rel_dir}/{fname}" if rel_dir else fname
            if should_include(rel_posix, p):
                collected.append((rel_posix, p))
    collected.sort(key=lambda item: item[0])
    return collected


def build_package(out_zip: Path, archive_root: str = "ai-course-project-F") -> dict:
    files = collect_files(PROJECT_ROOT)

    # 1. Secret leak scan before writing archive
    secret_hits: list[str] = []
    for rel_posix, path in files:
        secret_hits.extend(scan_for_secrets(rel_posix, path))
    if secret_hits:
        raise RuntimeError("检测到潜在敏感密钥，已中止打包：\n  - " + "\n  - ".join(secret_hits))

    # 2. Verify required course deliverables exist
    rel_set = {rel for rel, _ in files}
    missing = [f"{label} ({rel})" for label, rel in REQUIRED_DELIVERABLES if rel not in rel_set]
    if missing:
        raise RuntimeError("缺少课程关键交付文件：\n  - " + "\n  - ".join(missing))

    eval_csvs = sorted(rel for rel in rel_set if rel.startswith("eval/manual_rubric_") and rel.endswith(".csv"))
    report_files = sorted(
        rel
        for rel in rel_set
        if ("实验报告" in Path(rel).name or "experiment_report" in Path(rel).name.lower())
        and Path(rel).suffix.lower() in {".pdf", ".docx", ".md"}
    )

    out_zip.parent.mkdir(parents=True, exist_ok=True)
    raw_bytes = 0
    top_dir_sizes: dict[str, int] = {}

    with zipfile.ZipFile(out_zip, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for rel_posix, path in files:
            size = path.stat().st_size
            raw_bytes += size
            top_key = rel_posix.split("/", 1)[0] if "/" in rel_posix else "(root)"
            top_dir_sizes[top_key] = top_dir_sizes.get(top_key, 0) + size
            arcname = f"{archive_root}/{rel_posix}" if archive_root else rel_posix
            zf.write(path, arcname=arcname)

    zip_bytes = out_zip.stat().st_size
    if zip_bytes >= MAX_ZIP_BYTES:
        raise RuntimeError(
            f"压缩包体积超标：{zip_bytes / (1024 * 1024):.2f} MB >= 100.00 MB 上限！"
        )

    sha256 = hashlib.sha256(out_zip.read_bytes()).hexdigest().upper()
    summary = {
        "created_at": datetime.now().isoformat(timespec="seconds"),
        "zip_path": str(out_zip.resolve()),
        "sha256": sha256,
        "file_count": len(files),
        "raw_size_mb": round(raw_bytes / (1024 * 1024), 2),
        "zip_size_mb": round(zip_bytes / (1024 * 1024), 2),
        "under_100mb_limit": zip_bytes < MAX_ZIP_BYTES,
        "eval_csv_files": eval_csvs,
        "experiment_report_files": report_files,
        "size_by_top_level_kb": {
            k: round(v / 1024, 1) for k, v in sorted(top_dir_sizes.items(), key=lambda kv: -kv[1])
        },
    }
    return summary


def main() -> None:
    parser = argparse.ArgumentParser(description="Build clean <100MB course submission source ZIP")
    parser.add_argument(
        "--out",
        default=str(PROJECT_ROOT / "submission" / "ai-course-project-F-source.zip"),
        help="Output ZIP path (default: submission/ai-course-project-F-source.zip)",
    )
    parser.add_argument(
        "--root-folder",
        default="ai-course-project-F",
        help="Top-level directory name inside ZIP archive",
    )
    args = parser.parse_args()

    out_zip = Path(args.out)
    summary = build_package(out_zip, archive_root=args.root_folder)
    manifest_path = out_zip.with_suffix(".manifest.json")
    manifest_path.write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")

    print("=" * 64)
    print("选题 F 干净源码交付包打包与合规自检通过")
    print("=" * 64)
    print(f"输出路径  : {summary['zip_path']}")
    print(f"文件总数  : {summary['file_count']} 个")
    print(f"原始总大小: {summary['raw_size_mb']:.2f} MB")
    print(f"压缩包大小: {summary['zip_size_mb']:.2f} MB  （课程上限 < 100.00 MB：PASS）")
    print(f"SHA-256   : {summary['sha256']}")
    print(f"敏感密钥扫描: 0 命中（已排除 .env / *.db / .venv / node_modules / 模型与编译二进制）")
    if summary["eval_csv_files"]:
        print(f"评估题库表: 已包含 {', '.join(summary['eval_csv_files'])}")
    else:
        print("评估题库表: [提示] 尚未在 eval/ 下检测到 manual_rubric_*.csv")
    if summary["experiment_report_files"]:
        print(f"实验报告  : 已包含 {', '.join(summary['experiment_report_files'])}")
    else:
        print("实验报告  : [提示] 当前未包含实验报告文件；撰写完成后放入根目录或 docs/ 重跑本脚本即可自动纳入")
    print(f"清单文件  : {manifest_path.resolve()}")


if __name__ == "__main__":
    main()
