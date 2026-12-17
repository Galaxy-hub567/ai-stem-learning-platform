from pathlib import Path
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse
from sqlalchemy import text
from sqlmodel import Session

from app.database import get_session
from app.config import settings

router = APIRouter(prefix="/api", tags=["Health"])

_ALLOWED_DOWNLOAD_EXTS = frozenset({".exe", ".msi", ".zip", ".dmg", ".appimage"})


def list_public_downloads() -> list[dict]:
    root = settings.downloads_path
    if not root.is_dir():
        return []
    items: list[dict] = []
    for p in sorted(root.iterdir()):
        if not p.is_file():
            continue
        ext = p.suffix.lower()
        if ext not in _ALLOWED_DOWNLOAD_EXTS:
            continue
        name = p.name
        lower = name.lower()
        kind = "portable" if "portable" in lower or ext == ".zip" else "installer"
        platform = "macos" if ext == ".dmg" else ("linux" if ext == ".appimage" else "windows")
        items.append(
            {
                "filename": name,
                "url": f"/downloads/{name}",
                "size_bytes": p.stat().st_size,
                "kind": kind,
                "platform": platform,
                "version": settings.app_version,
            }
        )
    # Show installer before portable zip
    items.sort(key=lambda x: (0 if x["kind"] == "installer" else 1, x["filename"]))
    return items


def resolve_public_download(filename: str) -> Path:
    clean = (filename or "").strip()
    if not clean or "/" in clean or "\\" in clean or ".." in clean or "\x00" in clean:
        raise HTTPException(status_code=404, detail="安装包不存在")
    root = settings.downloads_path.resolve()
    if not root.is_dir():
        raise HTTPException(status_code=404, detail="安装包不存在")
    if clean == "latest-windows":
        candidates = [
            item["filename"]
            for item in list_public_downloads()
            if item["platform"] == "windows" and item["kind"] == "installer"
        ]
        if not candidates:
            raise HTTPException(status_code=404, detail="暂无可用的 Windows 安装包")
        clean = candidates[0]
    target = (root / clean).resolve()
    if not target.is_relative_to(root) or not target.is_file():
        raise HTTPException(status_code=404, detail="安装包不存在")
    if target.suffix.lower() not in _ALLOWED_DOWNLOAD_EXTS:
        raise HTTPException(status_code=404, detail="安装包不存在")
    return target


@router.get("/health", summary="服务健康检查")
def health_check(session: Session = Depends(get_session)):
    session.execute(text("SELECT 1")).scalar_one()
    root = settings.data_root_path if settings.app_mode.lower() != "production" else None
    canonical = settings.public_canonical_url.strip()
    return {
        "status": "ok",
        "app": "Orrery",
        "mode": settings.app_mode,
        "allow_demo_auth": settings.allow_demo_auth,
        "database": "postgresql" if settings.database_url.startswith(("postgresql", "postgres://")) else "sqlite",
        "database_ok": True,
        "max_upload_mb": settings.max_upload_mb,
        "portable_data_dir": str(root) if root else None,
        "canonical_url": canonical or None,
        "version": settings.app_version,
    }


@router.get("/downloads/manifest", summary="获取公开桌面安装包列表")
def downloads_manifest():
    return {
        "version": settings.app_version,
        "items": list_public_downloads(),
    }
