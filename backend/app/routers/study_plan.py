from typing import Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlmodel import Session

from app.database import get_session
from app.deps import get_current_user
from app.models import User
from app.personal_schemas import StudyPlanItemOut, StudyPlanTodayOut, StudyPlanPathOut
from app.services import study_plan_service as plans

router = APIRouter(prefix="/api/study-plan", tags=["Study plan"])


class Update(BaseModel):
    status: Literal["completed", "deferred", "dismissed"]


@router.get("/today", response_model=StudyPlanTodayOut)
def today(user: User = Depends(get_current_user), db: Session = Depends(get_session)):
    return plans.today(db, user)


@router.get("/path", response_model=StudyPlanPathOut)
def path(user: User = Depends(get_current_user), db: Session = Depends(get_session)):
    return plans.path(db, user)


@router.get("/items/{item_id}", response_model=StudyPlanItemOut)
def detail(item_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_session)):
    return plans.item_out(plans.owned_task(db, user.id, item_id))


@router.post("/items/{item_id}/start", response_model=StudyPlanItemOut)
def start(item_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_session)):
    return plans.start(db, user.id, item_id)


@router.patch("/items/{item_id}", response_model=StudyPlanItemOut)
def update(item_id: str, body: Update, user: User = Depends(get_current_user), db: Session = Depends(get_session)):
    item = plans.owned_task(db, user.id, item_id)
    item.status = body.status
    db.commit()
    return plans.item_out(item)
