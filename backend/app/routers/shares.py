"""
Shareable Interactive Artifact API (`/api/shares`) — Orrery v4 P1 Growth Engine.
  - POST /api/shares: create a permanent, versioned, publicly playable link `/share/:slug`.
  - GET  /api/shares/{slug}: PUBLIC endpoint (zero login required!) for students/teachers to
    open, drag sliders, and inspect SymPy/RK4 verification badges immediately.
  - POST /api/shares/{slug}/fork: clone a shared artifact directly into the authenticated user's
    Orrery learning session so they can run POE-T inquiry & modify parameters.
  - GET  /api/shares: list the current user's published artifact cards.
"""
from __future__ import annotations

import json
import secrets
from typing import Any, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlmodel import Session, select

from app.database import get_session
from app.deps import get_current_user
from app.models import LearningSession, LearningTurn, SharedArtifact, User

router = APIRouter(prefix="/api/shares", tags=["Orrery Shareable Interactive Artifacts"])


class ShareCreateRequest(BaseModel):
    subject: Literal["math", "physics", "chemistry"] = "math"
    artifact_kind: Literal["stem_scene", "physics_scene", "chemistry_scene", "sandbox_demo"]
    title: str = Field(min_length=1, max_length=200)
    payload: dict[str, Any]
    verification: Optional[dict[str, Any]] = None
    source_session_id: Optional[int] = None


def _safe_json(raw: str, default: Any) -> Any:
    try:
        return json.loads(raw) if raw else default
    except Exception:
        return default


def _serialize_share(row: SharedArtifact) -> dict[str, Any]:
    return {
        "id": row.id,
        "slug": row.slug,
        "share_url": f"/share/{row.slug}",
        "owner_id": row.owner_id,
        "author_name": row.author_name,
        "subject": row.subject,
        "artifact_kind": row.artifact_kind,
        "title": row.title,
        "version": row.version,
        "source_session_id": row.source_session_id,
        "payload": _safe_json(row.payload_json, {}),
        "verification": _safe_json(row.verification_json, None),
        "view_count": row.view_count,
        "fork_count": row.fork_count,
        "created_at": row.created_at.isoformat(),
    }


def _new_slug(db: Session) -> str:
    for _ in range(8):
        cand = secrets.token_urlsafe(7).replace("-", "").replace("_", "")[:10].lower()
        if len(cand) >= 8 and not db.exec(select(SharedArtifact).where(SharedArtifact.slug == cand)).first():
            return cand
    return secrets.token_hex(6)


@router.get("", summary="获取当前用户已分享的交互实验卡片列表")
def list_my_shares(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_session),
):
    rows = db.exec(
        select(SharedArtifact)
        .where(SharedArtifact.owner_id == user.id)
        .order_by(SharedArtifact.created_at.desc())
    ).all()
    return [_serialize_share(r) for r in rows[:50]]


@router.post("", status_code=status.HTTP_201_CREATED, summary="为交互实验生成可公开分享的独立链接")
def create_share(
    body: ShareCreateRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_session),
):
    # Compute version increment if the same user shares updates to the same session+title
    prev_rows = db.exec(
        select(SharedArtifact).where(
            SharedArtifact.owner_id == user.id,
            SharedArtifact.title == body.title.strip(),
            SharedArtifact.artifact_kind == body.artifact_kind,
        )
    ).all()
    next_ver = max((r.version for r in prev_rows), default=0) + 1

    verification = body.verification
    if verification is None and isinstance(body.payload, dict):
        verification = body.payload.get("verification")

    row = SharedArtifact(
        slug=_new_slug(db),
        owner_id=user.id,
        author_name=(user.display_name or user.id)[:80],
        subject=body.subject,
        artifact_kind=body.artifact_kind,
        title=body.title.strip()[:200],
        version=next_ver,
        source_session_id=body.source_session_id,
        payload_json=json.dumps(body.payload, ensure_ascii=False),
        verification_json=json.dumps(verification, ensure_ascii=False) if verification else "",
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return _serialize_share(row)


class PublicVerifyMathRequest(BaseModel):
    expr: str = Field(min_length=1, max_length=240)
    params: dict[str, float] = Field(default_factory=dict)
    domain: tuple[float, float] = (-6.0, 6.0)


class PublicVerifyPhysicsRequest(BaseModel):
    model_kind: Literal["charged_particle_em", "incline_block_energy"]
    params: dict[str, float] = Field(default_factory=dict)


@router.post("/public/verify-math", summary="公开分享页无登录即时 SymPy+NumPy 数学验算")
def public_verify_math(body: PublicVerifyMathRequest):
    from app.services.stem_verifier import verify_single_variable_function

    return verify_single_variable_function(
        expr_str=body.expr,
        param_values=body.params or None,
        domain=body.domain,
    )


@router.post("/public/verify-physics", summary="公开分享页无登录即时 L3 RK4 物理守恒验算")
def public_verify_physics(body: PublicVerifyPhysicsRequest):
    from app.services.physics_verifier import verify_physics_scene

    return verify_physics_scene(
        model_kind=body.model_kind,
        params=body.params or None,
    )


class PublicVerifyChemistryRequest(BaseModel):
    model_kind: Literal["equilibrium_shift", "molecule_3d"]
    params: dict[str, float] = Field(default_factory=dict)
    molecule_id: Optional[str] = None


@router.post("/public/verify-chemistry", summary="公开分享页无登录即时 L3 化学平衡/3D 分子验算")
def public_verify_chemistry(body: PublicVerifyChemistryRequest):
    from app.services.chemistry_verifier import verify_chemistry_scene

    return verify_chemistry_scene(
        model_kind=body.model_kind,
        params=body.params or None,
        molecule_id=body.molecule_id,
    )


@router.get("/{slug}", summary="公开读取分享实验卡片（无需登录即可打开操作与查看校验徽章）")
def get_public_share(
    slug: str,
    db: Session = Depends(get_session),
):
    row = db.exec(select(SharedArtifact).where(SharedArtifact.slug == slug.strip().lower())).first()
    if not row:
        raise HTTPException(status_code=404, detail="该实验分享链接不存在或已失效")
    row.view_count = (row.view_count or 0) + 1
    db.add(row)
    db.commit()
    db.refresh(row)
    return _serialize_share(row)


@router.post("/{slug}/fork", status_code=status.HTTP_201_CREATED, summary="一键复刻公开实验卡片到我的 Orrery 讲堂继续推演")
def fork_share_to_session(
    slug: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_session),
):
    row = db.exec(select(SharedArtifact).where(SharedArtifact.slug == slug.strip().lower())).first()
    if not row:
        raise HTTPException(status_code=404, detail="该实验分享链接不存在或已失效")

    payload = _safe_json(row.payload_json, {})
    plan = {
        "nodes": [
            {"id": "n1-observe", "title": f"复刻实操：{row.title[:24]}", "status": "current"},
            {"id": "n2-explain", "title": "参数变式与机制解释", "status": "upcoming"},
            {"id": "n3-transfer", "title": "独立迁移检验与星图沉淀", "status": "upcoming"},
        ],
        "edges": [
            {"from": "n1-observe", "to": "n2-explain"},
            {"from": "n2-explain", "to": "n3-transfer"},
        ],
    }

    ls = LearningSession(
        user_id=user.id,
        title=f"复刻 · {row.title}"[:180],
        subject=row.subject,
        mode="teach",
        phase="teaching",
        plan_json=json.dumps(plan, ensure_ascii=False),
        current_node_id="n1-observe",
    )
    db.add(ls)
    db.flush()
    assert ls.id is not None

    if row.artifact_kind == "stem_scene":
        widget = {"kind": "stem_scene", "title": row.title, "brief": row.title, "scene": payload}
        mode_tag = "native_mafs"
    elif row.artifact_kind == "physics_scene":
        widget = {"kind": "physics_scene", "title": row.title, "brief": row.title, "scene": payload}
        mode_tag = "native_rk4"
    elif row.artifact_kind == "chemistry_scene":
        widget = {"kind": "chemistry_scene", "title": row.title, "brief": row.title, "scene": payload}
        mode_tag = "native_chemistry"
    else:
        widget = {
            "kind": "sandbox_demo",
            "skill": "interactive-sim-builder",
            "title": row.title,
            "brief": row.title,
            "artifact": payload,
        }
        mode_tag = "sandbox_fork"

    db.add(
        LearningTurn(
            session_id=ls.id,
            role="assistant",
            phase="teaching",
            content_md=(
                f"已从 **{row.author_name}** 分享的实验卡片（v{row.version}，`/share/{row.slug}`）复刻至你的专属讲堂。\n\n"
                "现在可以在右侧交互实验室自由拖动参数，点击 **「记录当前实验读数并进入解释」** 开启 POE-T 深度推演，或直接向我追问本题变式。"
            ),
            mode="share_fork",
        )
    )
    db.add(
        LearningTurn(
            session_id=ls.id,
            role="demo_artifact",
            phase="teaching",
            content_md=f"已载入复刻实验：**{row.title}**",
            widget_json=json.dumps(widget, ensure_ascii=False),
            mode=mode_tag,
        )
    )
    row.fork_count = (row.fork_count or 0) + 1
    db.add(row)
    db.commit()

    return {
        "session_id": ls.id,
        "slug": row.slug,
        "fork_count": row.fork_count,
        "title": ls.title,
    }
