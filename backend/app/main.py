from contextlib import asynccontextmanager
from fastapi import FastAPI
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
    settings.upload_path.mkdir(parents=True, exist_ok=True)
    settings.export_path.mkdir(parents=True, exist_ok=True)
    create_db_and_tables()
    yield


app = FastAPI(
    title=settings.app_name,
    version=settings.app_version,
    description=(
        "面向高中数学、物理、化学的分省个性化学习与测验系统后端 API。"
        "所有业务请求请通过请求头 `X-User-Id` 指定测试用户（如 `teacher_1`、`student_a`、`student_b`、`student_c`）。"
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
app.include_router(copilot.router)
app.include_router(stats_reports.router)
