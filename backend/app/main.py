from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import settings
from app.database import create_db_and_tables
from app.routers import health, llm, provinces, resources, users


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
app.include_router(provinces.router)
app.include_router(users.router)
app.include_router(llm.router)
app.include_router(resources.router)
