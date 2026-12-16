from fastapi import APIRouter, Depends
from sqlalchemy import text
from sqlmodel import Session

from app.database import get_session
from app.config import settings

router = APIRouter(prefix="/api", tags=["Health"])


@router.get("/health", summary="服务健康检查")
def health_check(session: Session = Depends(get_session)):
    session.execute(text("SELECT 1")).scalar_one()
    root = settings.data_root_path if settings.app_mode.lower() != "production" else None
    return {
        "status": "ok",
        "app": "Orrery",
        "mode": settings.app_mode,
        "allow_demo_auth": settings.allow_demo_auth,
        "database": "postgresql" if settings.database_url.startswith(("postgresql", "postgres://")) else "sqlite",
        "database_ok": True,
        "max_upload_mb": settings.max_upload_mb,
        "portable_data_dir": str(root) if root else None,
        "version": settings.app_version,
    }
