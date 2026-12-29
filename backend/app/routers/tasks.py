import json
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import update
from sqlmodel import Session, select

from app.database import get_session
from app.deps import get_current_user
from app.models import AsyncTask, User, utc_now
from app.schemas import AsyncTaskOut
from app.worker_handlers import finalize_interrupted_grading

router = APIRouter(prefix="/api/tasks", tags=["Async Tasks"])


def _to_task_out(t: AsyncTask) -> AsyncTaskOut:
    parsed_result = None
    if t.result_json:
        try:
            parsed_result = json.loads(t.result_json)
        except json.JSONDecodeError:
            parsed_result = {"raw": t.result_json}
    return AsyncTaskOut(
        task_id=t.id,
        user_id=t.user_id,
        task_type=t.task_type,
        status=t.status,
        result=parsed_result,
        error_msg=t.error_msg,
        created_at=t.created_at,
        started_at=t.started_at,
        finished_at=t.finished_at,
    )


@router.get("", response_model=list[AsyncTaskOut], summary="查询当前用户的异步任务列表（按用户隔离）")
def list_my_tasks(
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    rows = session.exec(
        select(AsyncTask)
        .where(AsyncTask.user_id == user.id)
        .order_by(AsyncTask.created_at.desc())
        .limit(50)
    ).all()
    return [_to_task_out(r) for r in rows]


@router.get("/{task_id}", response_model=AsyncTaskOut, summary="轮询单个异步任务状态与结果")
def get_task_status(
    task_id: str,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    task = session.get(AsyncTask, task_id)
    if not task:
        raise HTTPException(status_code=404, detail="异步任务不存在")
    if task.user_id != user.id:
        raise HTTPException(status_code=403, detail="无权查看其他用户的任务状态")
    return _to_task_out(task)


@router.post("/{task_id}/cancel", response_model=AsyncTaskOut, summary="取消排队中或进行中的异步任务（运行中任务返回后自动放弃入库）")
def cancel_task(
    task_id: str,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    task = session.get(AsyncTask, task_id)
    if not task:
        raise HTTPException(status_code=404, detail="异步任务不存在")
    if task.user_id != user.id:
        raise HTTPException(status_code=403, detail="无权取消其他用户的任务")
    if task.status in {"queued", "running"}:
        now = utc_now()
        cancelled = session.exec(
            update(AsyncTask)
            .where(
                AsyncTask.id == task_id,
                AsyncTask.user_id == user.id,
                AsyncTask.status.in_(["queued", "running"]),  # type: ignore[union-attr]
            )
            .values(
                status="cancelled",
                error_msg="任务已由用户主动取消",
                finished_at=now,
                lease_expires_at=None,
            )
        )
        if cancelled.rowcount == 1:
            finalize_interrupted_grading(session, task)
        session.commit()
        session.refresh(task)
    return _to_task_out(task)
