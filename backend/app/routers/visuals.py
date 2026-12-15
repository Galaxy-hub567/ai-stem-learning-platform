from fastapi import APIRouter, Depends
from sqlmodel import Session

from app.database import get_session
from app.deps import get_current_user
from app.llm.providers import get_effective_llm_config
from app.models import User
from app.schemas import VisualGenerateRequest, VisualGenerateResponse
from app.services.visual_synth import generate_dynamic_visual

router = APIRouter(prefix="/api/visuals", tags=["Generative Dynamic Simulation & Video Studio"])


@router.post(
    "/generate",
    response_model=VisualGenerateResponse,
    summary="为任意高中数理化题目或课本章节实时生成动态交互画板（支持参数调节与录制导出讲解视频）",
)
def generate_visual_simulation(
    body: VisualGenerateRequest,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    cfg = get_effective_llm_config(session, user.id)
    result = generate_dynamic_visual(
        cfg,
        problem_text=body.problem_text,
        subject=body.subject,
        chapter_title=body.chapter_title,
        explanation_md=body.explanation_md,
    )
    return VisualGenerateResponse(**result)
