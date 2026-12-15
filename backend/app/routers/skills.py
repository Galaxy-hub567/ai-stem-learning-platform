import json
import queue
import threading
import time
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlmodel import Session

from app.database import get_session
from app.deps import get_current_user
from app.llm.providers import get_effective_llm_config
from app.models import User
from app.skills.registry import skill_registry
from app.skills.sim_builder import run_interactive_sim_skill
from app.skills.video_director import run_explainer_video_skill

router = APIRouter(prefix="/api/skills", tags=["Agent Skills Registry & Specialist Subagents"])


class SimGenerateRequest(BaseModel):
    problem_text: str = Field(default="", max_length=4000)
    subject: Literal["math", "physics", "chemistry"] = "physics"
    chapter_title: str = Field(default="", max_length=160)
    feedback: str = Field(default="", max_length=1000)
    previous_html: str = Field(default="", max_length=60000)
    image_data_url: Optional[str] = Field(default=None, max_length=12_000_000)
    allow_offline_fallback: bool = False


class VideoGenerateRequest(BaseModel):
    problem_text: str = Field(default="", max_length=4000)
    subject: Literal["math", "physics", "chemistry"] = "physics"
    solution_md: str = Field(default="", max_length=6000)
    image_data_url: Optional[str] = Field(default=None, max_length=12_000_000)
    allow_offline_fallback: bool = False


@router.get("", summary="列出已加载的所有 SKILL.md 专业技能包")
def list_loaded_skills(include_instructions: bool = False):
    return {
        "skills": skill_registry.list_skills(include_instructions=include_instructions),
        "count": len(skill_registry.list_skills()),
    }


@router.get("/{skill_name}", summary="查看单个 SKILL.md 完整规范与校验规则")
def get_skill_detail(skill_name: str):
    spec = skill_registry.get(skill_name)
    if not spec:
        raise HTTPException(status_code=404, detail=f"未找到技能：{skill_name}")
    return spec.to_public_dict(include_instructions=True)


@router.post("/sim/generate", summary="调用 interactive-sim-builder 技能，针对任意题目或截图实时生成并校验交互仿真")
def generate_interactive_sim(
    body: SimGenerateRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_session),
):
    if len(body.problem_text.strip()) < 2 and not body.image_data_url:
        raise HTTPException(status_code=400, detail="请输入题目描述或直接粘贴/上传一道题目图片")
    cfg = get_effective_llm_config(db, user.id)
    try:
        return run_interactive_sim_skill(
            cfg=cfg,
            problem_text=body.problem_text,
            subject=body.subject,
            chapter_title=body.chapter_title,
            feedback=body.feedback,
            previous_html=body.previous_html,
            allow_offline_fallback=body.allow_offline_fallback,
            image_data_url=body.image_data_url,
        )
    except ValueError as exc:
        code = 428 if cfg.source == "unconfigured" else 502
        raise HTTPException(status_code=code, detail=str(exc)) from exc


@router.post("/sim/stream", summary="SSE 流式调用 interactive-sim-builder（实时推送思考过程、代码字节进度与沙箱校验）")
def stream_interactive_sim(
    body: SimGenerateRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_session),
):
    if len(body.problem_text.strip()) < 2 and not body.image_data_url:
        raise HTTPException(status_code=400, detail="请输入题目描述或直接粘贴/上传一道题目图片")
    cfg = get_effective_llm_config(db, user.id)

    def _sse(event: str, data: dict) -> str:
        return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"

    def generator():
        q: queue.Queue = queue.Queue()
        t0 = time.monotonic()

        def on_event(ev: str, payload: dict) -> None:
            q.put((ev, {**payload, "elapsed_s": round(time.monotonic() - t0, 1)}))

        def worker() -> None:
            try:
                res = run_interactive_sim_skill(
                    cfg=cfg,
                    problem_text=body.problem_text,
                    subject=body.subject,
                    chapter_title=body.chapter_title,
                    feedback=body.feedback,
                    previous_html=body.previous_html,
                    allow_offline_fallback=body.allow_offline_fallback,
                    image_data_url=body.image_data_url,
                    on_event=on_event,
                )
                q.put(("artifact", res))
            except Exception as exc:
                q.put(("error", {"message": str(exc)}))
            finally:
                q.put(("done", {"elapsed_s": round(time.monotonic() - t0, 1)}))

        threading.Thread(target=worker, daemon=True).start()
        while True:
            try:
                ev, payload = q.get(timeout=1.5)
                yield _sse(ev, payload)
                if ev == "done":
                    break
            except queue.Empty:
                yield _sse("ping", {"elapsed_s": round(time.monotonic() - t0, 1)})

    return StreamingResponse(
        generator(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.post("/video/generate", summary="调用 explainer-video-director 技能，生成 3Blue1Brown 风格分镜讲解视频与 Manim 脚本")
def generate_explainer_video(
    body: VideoGenerateRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_session),
):
    if len(body.problem_text.strip()) < 2 and not body.image_data_url:
        raise HTTPException(status_code=400, detail="请输入题目描述或直接粘贴/上传一道题目图片")
    cfg = get_effective_llm_config(db, user.id)
    try:
        return run_explainer_video_skill(
            cfg=cfg,
            problem_text=body.problem_text,
            subject=body.subject,
            solution_md=body.solution_md,
            allow_offline_fallback=body.allow_offline_fallback,
            image_data_url=body.image_data_url,
        )
    except ValueError as exc:
        code = 428 if cfg.source == "unconfigured" else 502
        raise HTTPException(status_code=code, detail=str(exc)) from exc
