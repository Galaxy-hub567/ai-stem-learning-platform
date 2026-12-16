import json

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlmodel import Session

from app.database import get_session
from app.deps import get_current_user
from app.models import PersonalMemory, ProvinceProfile, User, VaultChange, utc_now
from app.personal_schemas import (
    LearnerProfileOut, LearnerProfileUpdate, MemoryKind, MemoryStatus,
    PersonalMemoryOut, PersonalMemoryListOut,
)
from app.services.personal_service import memories_for, memory_out, profile_for, profile_out, user_timezone

router = APIRouter(prefix="/api/personal", tags=["Personal"])


class MemoryCreate(BaseModel):
    kind: MemoryKind = "preference"
    content: str = Field(min_length=1, max_length=600)
    subject: str | None = None
    concept_key: str | None = None
    status: MemoryStatus = "active"


class MemoryPatch(BaseModel):
    kind: MemoryKind | None = None
    content: str | None = Field(None, min_length=1, max_length=600)
    subject: str | None = None
    concept_key: str | None = None
    status: MemoryStatus | None = None


@router.get("/profile", response_model=LearnerProfileOut)
def profile(user: User = Depends(get_current_user), db: Session = Depends(get_session)):
    return profile_out(db, user)


@router.patch("/profile", response_model=LearnerProfileOut)
def update_profile(body: LearnerProfileUpdate, user: User = Depends(get_current_user), db: Session = Depends(get_session)):
    p = profile_for(db, user)
    for key, value in body.model_dump(exclude_unset=True).items():
        if value is None and key not in {"target_province_code", "daily_minutes", "target_exam_date"}:
            raise HTTPException(422, f"{key} 不能为空")
        if key == "target_province_code" and value is not None:
            value = value.upper()
            if not db.get(ProvinceProfile, value):
                raise HTTPException(422, "无效考区")
        if key == "timezone_name":
            user_timezone(value)
        if key == "subject_preferences":
            key, value = "subject_preferences_json", json.dumps(value, ensure_ascii=False)
        setattr(p, key, value)
    p.updated_at = utc_now()
    p.revision += 1
    db.add(p)
    db.add(VaultChange(user_id=user.id, operation="profile", revision=p.revision))
    db.commit()
    return profile_out(db, user)


@router.get("/memories", response_model=PersonalMemoryListOut)
def memories(user: User = Depends(get_current_user), db: Session = Depends(get_session)):
    rows = memories_for(db, user.id)
    return {key: [memory_out(m) for m in rows if m.status == status]
            for key, status in (("active", "active"), ("candidates", "candidate"), ("paused", "paused"))}


def _save(db, memory):
    memory.content = memory.content.strip()
    if not memory.content:
        raise HTTPException(422, "记忆内容不能为空")
    memory.updated_at = utc_now()
    if memory.status == "active" and not memory.confirmed_at:
        memory.confirmed_at = memory.updated_at
    db.add(memory)
    db.add(VaultChange(user_id=memory.user_id, operation="memory", revision=memory.revision))
    db.commit()
    return memory_out(memory)


def _owned(db, uid, memory_id):
    memory = db.get(PersonalMemory, memory_id)
    if not memory or memory.user_id != uid:
        raise HTTPException(404, "记忆不存在")
    return memory


@router.post("/memories", response_model=PersonalMemoryOut, status_code=201)
def create_memory(body: MemoryCreate, user: User = Depends(get_current_user), db: Session = Depends(get_session)):
    return _save(db, PersonalMemory(user_id=user.id, origin="user", **body.model_dump()))


@router.patch("/memories/{memory_id}", response_model=PersonalMemoryOut)
def edit_memory(memory_id: str, body: MemoryPatch, user: User = Depends(get_current_user), db: Session = Depends(get_session)):
    memory = _owned(db, user.id, memory_id)
    for key, value in body.model_dump(exclude_unset=True).items():
        if value is None and key not in {"subject", "concept_key"}:
            raise HTTPException(422, f"{key} 不能为空")
        setattr(memory, key, value)
    memory.revision += 1
    return _save(db, memory)


@router.delete("/memories/{memory_id}")
def delete_memory(memory_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_session)):
    db.delete(_owned(db, user.id, memory_id))
    db.add(VaultChange(user_id=user.id, operation="memory"))
    db.commit()
    return {"deleted": True, "id": memory_id}
