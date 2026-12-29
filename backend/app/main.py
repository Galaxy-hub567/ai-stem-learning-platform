from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.security import validate_production_security
from fastapi.middleware.cors import CORSMiddleware

from app.config import settings
from app.database import create_db_and_tables
from app.routers import (
    adaptive,
    auth,
    chatgpt_oauth,
    classrooms,
    copilot,
    curriculum,
    discover,
    flashcards,
    harness,
    health,
    knowledge,
    llm,
    notes,
    personal,
    study_plan,
    vault,
    provinces,
    quizzes,
    resources,
    shares,
    skills,
    stats_reports,
    submissions,
    tasks,
    textbooks,
    tutor,
    users,
    visuals,
    wrong_questions,
)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    validate_production_security()
    Path(settings.vault_dir).mkdir(parents=True, exist_ok=True)
    settings.upload_path.mkdir(parents=True, exist_ok=True)
    settings.export_path.mkdir(parents=True, exist_ok=True)
    create_db_and_tables()
    yield


app = FastAPI(
    title=settings.app_name,
    version=settings.app_version,
    description=(
        "面向高中数学、物理、化学的分省个性化学习与测验系统后端 API。"
        "请使用 Authorization: Bearer 登录凭证访问受保护的接口。"
    ),
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(health.router)
app.include_router(auth.router)
app.include_router(classrooms.router)
app.include_router(textbooks.router)
app.include_router(skills.router)
app.include_router(shares.router)
app.include_router(flashcards.router)
app.include_router(harness.router)
app.include_router(visuals.router)
app.include_router(provinces.router)
app.include_router(curriculum.router)
app.include_router(users.router)
app.include_router(llm.router)
app.include_router(chatgpt_oauth.router)
app.include_router(resources.router)
app.include_router(tasks.router)
app.include_router(quizzes.router)
app.include_router(knowledge.router)
app.include_router(submissions.router)
app.include_router(wrong_questions.router)
app.include_router(adaptive.router)
app.include_router(tutor.router)
app.include_router(notes.router)
app.include_router(personal.router)
app.include_router(study_plan.router)
app.include_router(vault.router)
app.include_router(discover.router)
app.include_router(copilot.router)
app.include_router(stats_reports.router)


@app.get("/downloads/{filename}", include_in_schema=False)
def download_public_installer(filename: str):
    target = health.resolve_public_download(filename)
    return FileResponse(
        target,
        media_type="application/octet-stream",
        filename=target.name,
        headers={"Cache-Control": "public, max-age=300"},
    )


def mount_frontend_spa(app: FastAPI, dist_dir: str | Path) -> None:
    root = Path(dist_dir).resolve()
    assets = root / "assets"
    if assets.is_dir() and assets.resolve().is_relative_to(root):
        app.mount("/assets", StaticFiles(directory=assets), name="assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    def frontend(full_path: str):
        if full_path.split("/", 1)[0] in {"api", "downloads", "assets"}:
            raise HTTPException(status_code=404)
        if "\\" in full_path or ":" in full_path or ".." in full_path.split("/") or "\x00" in full_path:
            raise HTTPException(status_code=404)
        target = (root / full_path).resolve()
        if not target.is_relative_to(root):
            raise HTTPException(status_code=404)
        if not target.is_file():
            target = (root / "index.html").resolve()
            if not target.is_relative_to(root) or not target.is_file():
                raise HTTPException(status_code=404)
        headers = {"Cache-Control": "no-cache"} if target.name == "index.html" else {}
        return FileResponse(target, headers=headers)


if settings.serve_frontend:
    mount_frontend_spa(app, settings.frontend_dist_dir)
