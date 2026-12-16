import json
from datetime import timedelta, timezone
from hashlib import sha256
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import HTTPException
from sqlmodel import select

from app.models import LearnerProfile, PersonalMemory, ProvinceProfile, VaultChange
from app.services.fsrs_service import utc


def user_timezone(name):
    try:
        return ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError):
        # Windows installations without an IANA bundle can still use the default.
        if name == "Asia/Shanghai":
            return timezone(timedelta(hours=8))
        if name in ("UTC", "Etc/UTC"):
            return timezone.utc
        raise HTTPException(422, "无效或不可用的时区")


def profile_for(db, user):
    return db.get(LearnerProfile, user.id) or LearnerProfile(user_id=user.id, updated_at=user.created_at)


def profile_out(db, user):
    profile = profile_for(db, user)
    code = profile.target_province_code or user.province_code
    province = db.get(ProvinceProfile, code)
    return dict(user_id=user.id, teaching_style=profile.teaching_style, grade=user.grade,
                effective_province_code=code, effective_province_name=province.name if province else code,
                target_province_code=profile.target_province_code, daily_minutes=profile.daily_minutes,
                target_exam_date=profile.target_exam_date, timezone_name=profile.timezone_name,
                subject_preferences=json.loads(profile.subject_preferences_json),
                vault_context_enabled=profile.vault_context_enabled,
                memory_suggestions_enabled=profile.memory_suggestions_enabled,
                offline_mirror_enabled=profile.offline_mirror_enabled,
                revision=profile.revision, updated_at=utc(profile.updated_at))


def memories_for(db, uid):
    return db.exec(select(PersonalMemory).where(
        PersonalMemory.user_id == uid, PersonalMemory.status.in_(["active", "candidate", "paused"]),
    ).order_by(PersonalMemory.updated_at.desc())).all()


def memory_out(m):
    return dict(id=m.id, kind=m.kind, content=m.content, subject=m.subject, concept_key=m.concept_key,
                status=m.status, origin=m.origin, source_refs=json.loads(m.source_refs_json),
                revision=m.revision, created_at=utc(m.created_at), updated_at=utc(m.updated_at),
                confirmed_at=utc(m.confirmed_at) if m.confirmed_at else None)


def propose(db, uid, *, key, subject, concept, kind, content, refs):
    # The student can disable suggestions while a teaching turn is in flight.
    profile = db.get(LearnerProfile, uid, populate_existing=True)
    if not profile or not profile.memory_suggestions_enabled:
        return None
    digest = sha256(key.encode()).hexdigest()
    if db.exec(select(PersonalMemory.id).where(
        PersonalMemory.user_id == uid, PersonalMemory.dedupe_key == digest,
    )).first():
        return None
    memory = PersonalMemory(user_id=uid, kind=kind, content=content[:600], subject=subject,
                            concept_key=concept, source_refs_json=json.dumps(refs, ensure_ascii=False),
                            status="candidate", origin="ai", dedupe_key=digest)
    db.add(memory)
    db.add(VaultChange(user_id=uid, operation="memory"))
    return memory
