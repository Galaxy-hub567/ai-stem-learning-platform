"""
Shareable Interactive Artifact API (`/api/shares`) — Orrery v4 P1 Growth Engine.
  - POST /api/shares: create a permanent, versioned, publicly playable link `/share/:slug`.
  - GET  /api/shares/{slug}: PUBLIC endpoint (zero login required!) for students/teachers to
    open, drag sliders, and inspect SymPy/RK4 verification badges immediately.
  - POST /api/shares/{slug}/fork: clone a shared artifact directly into the authenticated user's
    Orrery learning session for further experiments.
  - GET  /api/shares: list the current user's published artifact cards.
"""
from __future__ import annotations

import json
import secrets
from typing import Any, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import func, update
from sqlmodel import Session, select

from app.database import get_session
from app.deps import get_current_user, require_teacher
from app.models import (
    Classroom, ClassroomAssignment, ClassroomMember, LearningSession, LearningTurn,
    SharedArtifact, User, utc_now,
)

router = APIRouter(prefix="/api/shares", tags=["Orrery Shareable Interactive Artifacts"])


class ShareCreateRequest(BaseModel):
    subject: Literal["math", "physics", "chemistry"] = "math"
    artifact_kind: Literal["stem_scene", "physics_scene", "chemistry_scene", "sandbox_demo"]
    title: str = Field(min_length=1, max_length=200)
    payload: dict[str, Any]
    verification: Optional[dict[str, Any]] = None
    source_session_id: Optional[int] = None
    is_public_gallery: bool = False
    tags: list[str] = Field(default_factory=list)


class ShareForkRequest(BaseModel):
    assignment_id: Optional[int] = Field(default=None, gt=0, strict=True)
    classroom_id: Optional[int] = Field(default=None, gt=0, strict=True)
    assignment_created_at: Optional[str] = Field(default=None, max_length=48)
    payload_override: Optional[dict[str, Any]] = None
    verification_override: Optional[dict[str, Any]] = None
    title_override: Optional[str] = Field(default=None, max_length=200)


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
        "is_public_gallery": row.is_public_gallery,
        "is_featured": row.is_featured,
        "teacher_verified": row.teacher_verified,
        "endorsed_by": row.endorsed_by,
        "tags": _safe_json(row.tags_json, []),
        "created_at": row.created_at.isoformat(),
    }


def ensure_featured_gallery_seed(db: Session) -> int:
    """
    Idempotently seed 6 verified flagship STEM interactive cards into the public Gallery
    (2 Math Mafs + 2 Physics RK4 + 2 Chemistry 3D/Equilibrium) — every card runs real
    SymPy / NumPy RK4 / Van 't Hoff verification before insertion!
    """
    existing_slugs = {
        r.slug
        for r in db.exec(select(SharedArtifact).where(SharedArtifact.is_featured == True)).all()  # noqa: E712
    }
    if len(existing_slugs) >= 6:
        return 0

    owner = db.exec(select(User).where(User.role == "teacher")).first() or db.exec(select(User)).first()
    if not owner:
        return 0

    from app.services.chemistry_verifier import build_verified_chemistry_scene
    from app.services.physics_verifier import build_verified_physics_scene
    from app.services.stem_verifier import build_verified_mafs_scene

    seeds = [
        (
            "math-exp-01",
            "math",
            "stem_scene",
            ["导数压轴", "含参零点", "SymPy 校验"],
            build_verified_mafs_scene("含参函数 f(x)=a*e^x - x^2 的单调性与极值讨论", title="含参导数 $f(x)=a\\cdot e^x - x^2$ 零点与极值"),
        ),
        (
            "math-log-02",
            "math",
            "stem_scene",
            ["对数放缩", "切线不等式", "SymPy 校验"],
            build_verified_mafs_scene("对数函数 ln(x) - a*x + 1 切线放缩与单调区间", title="对数函数 $\\ln(x)-ax+1$ 切线放缩实验"),
        ),
        (
            "phys-em-03",
            "physics",
            "physics_scene",
            ["电磁组合场", "洛伦兹力", "RK4 L3校验"],
            build_verified_physics_scene("带电粒子垂直进入匀强电场与匀强磁场组合场偏转", model_kind="charged_particle_em", title="带电粒子电磁组合场偏转与回旋半径"),
        ),
        (
            "phys-sl-04",
            "physics",
            "physics_scene",
            ["斜面滑块", "功能关系", "RK4 L3校验"],
            build_verified_physics_scene("斜面滑块摩擦力与机械能守恒能量条实验", model_kind="incline_block_energy", title="斜面滑块动力学与摩擦生热功能转化"),
        ),
        (
            "chem-eq-05",
            "chemistry",
            "chemistry_scene",
            ["勒夏特列", "合成氨平衡", "催化剂不变性"],
            build_verified_chemistry_scene("工业合成氨化学平衡移动与温度压强催化剂影响", model_kind="equilibrium_shift", title="合成氨平衡移动与催化剂速率-转化率对照"),
        ),
        (
            "chem-3d-06",
            "chemistry",
            "chemistry_scene",
            ["3D 分子构型", "VSEPR 键角", "有机共轭"],
            build_verified_chemistry_scene("苯 C6H6 与甲烷 CH4 分子 3D 空间构型与杂化方式", model_kind="molecule_3d", molecule_id="C6H6", title="苯环与甲烷 3D 空间构型与 VSEPR 键角"),
        ),
    ]

    added = 0
    for slug, subj, kind, tags, scene in seeds:
        if slug in existing_slugs or db.exec(select(SharedArtifact).where(SharedArtifact.slug == slug)).first():
            continue
        db.add(
            SharedArtifact(
                slug=slug,
                owner_id=owner.id,
                author_name="Orrery 教研精选",
                subject=subj,
                artifact_kind=kind,
                title=scene["title"],
                version=1,
                payload_json=json.dumps(scene, ensure_ascii=False),
                verification_json=json.dumps(scene.get("verification") or {}, ensure_ascii=False),
                view_count=18 + added * 7,
                fork_count=4 + added * 2,
                is_public_gallery=True,
                is_featured=True,
                teacher_verified=True,
                endorsed_by="Orrery 数理化教研组",
                tags_json=json.dumps(tags, ensure_ascii=False),
            )
        )
        added += 1
    if added:
        db.commit()
    return added


def _new_slug(db: Session) -> str:
    for _ in range(8):
        cand = secrets.token_urlsafe(7).replace("-", "").replace("_", "")[:10].lower()
        if len(cand) >= 8 and not db.exec(select(SharedArtifact).where(SharedArtifact.slug == cand)).first():
            return cand
    return secrets.token_hex(6)


def _extract_preview(kind: str, payload: Any, title: str = "") -> dict[str, Any]:
    if not isinstance(payload, dict):
        return {"kind": kind}
    raw_params = payload.get("params")
    params = (
        {
            p.get("name"): p.get("value")
            for p in raw_params
            if isinstance(p, dict) and p.get("name")
        }
        if isinstance(raw_params, list)
        else {}
    )
    if kind == "chemistry_scene":
        raw_mol = payload.get("molecule")
        mol = raw_mol if isinstance(raw_mol, dict) else {}
        return {
            "kind": "chemistry_scene",
            "model_kind": payload.get("model_kind", "equilibrium_shift"),
            "subtitle": str(payload.get("subtitle") or "")[:140],
            "molecule_id": str(mol.get("id") or mol.get("formula") or ""),
            "params": params,
        }
    if kind == "physics_scene":
        mk = str(payload.get("model_kind") or "charged_particle_em")
        safe_title = str(title or "")
        if ("类平抛" in safe_title or ("电场" in safe_title and "磁场" not in safe_title)) and "斜面" not in safe_title and "滑块" not in safe_title:
            mk = "electric_parabola"
        return {
            "kind": "physics_scene",
            "model_kind": mk,
            "subtitle": str(payload.get("subtitle") or "")[:140],
            "params": params,
        }
    if kind == "stem_scene":
        raw_fns = payload.get("functions")
        fns = raw_fns if isinstance(raw_fns, list) else []
        first_expr = (fns[0].get("expr") if fns and isinstance(fns[0], dict) else "") or payload.get("expr") or ""
        return {
            "kind": "stem_scene",
            "expr": str(first_expr)[:140],
            "expression_latex": str(payload.get("expression_latex") or "")[:140],
            "subtitle": str(payload.get("subtitle") or "")[:140],
            "domain": payload.get("domain", [-4, 4]),
            "range": payload.get("range", [-4, 6]),
            "params": params,
        }
    return {
        "kind": kind,
        "subtitle": str(payload.get("summary") or payload.get("notes") or "")[:140],
    }


@router.get("/gallery", summary="公开作品精选广场（按学科/校验状态/热度检索可交互 STEM 作品）")
def list_public_gallery(
    subject: Optional[str] = None,
    artifact_kind: Optional[str] = None,
    search: Optional[str] = None,
    teacher_verified_only: bool = False,
    sort: Literal["featured", "popular", "newest"] = "featured",
    db: Session = Depends(get_session),
):
    ensure_featured_gallery_seed(db)
    q = select(SharedArtifact).where(SharedArtifact.is_public_gallery == True)  # noqa: E712
    if subject in {"math", "physics", "chemistry"}:
        q = q.where(SharedArtifact.subject == subject)
    if artifact_kind in {"stem_scene", "physics_scene", "chemistry_scene", "sandbox_demo"}:
        q = q.where(SharedArtifact.artifact_kind == artifact_kind)
    if teacher_verified_only:
        q = q.where(SharedArtifact.teacher_verified == True)  # noqa: E712
    rows = db.exec(q).all()

    # Keep only the latest version when the same author publishes multiple versions of the same title
    deduped: dict[tuple[str, str, str], SharedArtifact] = {}
    for r in rows:
        key = (r.owner_id, r.title.strip(), r.artifact_kind)
        prev = deduped.get(key)
        if prev is None or (r.is_featured and not prev.is_featured) or (r.version, r.id or 0) > (prev.version, prev.id or 0):
            deduped[key] = r
    rows = list(deduped.values())

    term = (search or "").strip().lower()
    if term:
        rows = [
            r
            for r in rows
            if term in r.title.lower()
            or term in r.author_name.lower()
            or term in (r.tags_json or "").lower()
        ]

    if sort == "popular":
        rows.sort(key=lambda r: (-(r.fork_count * 3 + r.view_count), -(r.id or 0)))
    elif sort == "newest":
        rows.sort(key=lambda r: r.created_at, reverse=True)
    else:
        rows.sort(key=lambda r: (not r.is_featured, not r.teacher_verified, -(r.fork_count * 3 + r.view_count)))

    items = []
    for r in rows[:60]:
        try:
            ser = _serialize_share(r)
            raw_payload = ser.pop("payload", None)
            try:
                ser["preview"] = _extract_preview(r.artifact_kind, raw_payload, r.title)
            except Exception:
                ser["preview"] = {"kind": r.artifact_kind}
            items.append(ser)
        except Exception:
            continue
    return {
        "items": items,
        "stats": {
            "total": len(items),
            "teacher_verified": sum(1 for r in rows if r.teacher_verified),
            "total_forks": sum(r.fork_count for r in rows),
        },
    }


@router.post("/{slug}/endorse", summary="教师教研审核背书：为已校验的交互作品盖章「教师教研推荐」")
def endorse_shared_artifact(
    slug: str,
    teacher: User = Depends(require_teacher),
    db: Session = Depends(get_session),
):
    row = db.exec(select(SharedArtifact).where(SharedArtifact.slug == slug.strip().lower())).first()
    if not row:
        raise HTTPException(status_code=404, detail="作品不存在")
    row.teacher_verified = True
    row.is_public_gallery = True
    row.endorsed_by = (teacher.display_name or teacher.id)[:80]
    db.add(row)
    db.commit()
    db.refresh(row)
    return _serialize_share(row)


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
    if body.source_session_id is not None:
        ls = db.get(LearningSession, body.source_session_id)
        if not ls:
            raise HTTPException(status_code=404, detail="关联的学习会话不存在")
        if ls.user_id != user.id:
            raise HTTPException(status_code=403, detail="无权关联其他用户的学习会话")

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
        is_public_gallery=body.is_public_gallery,
        teacher_verified=(user.role == "teacher"),
        endorsed_by=(user.display_name or user.id)[:80] if user.role == "teacher" else "",
        tags_json=json.dumps(body.tags[:6], ensure_ascii=False),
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
    db.exec(
        update(SharedArtifact)
        .where(SharedArtifact.id == row.id)
        .values(view_count=func.coalesce(SharedArtifact.view_count, 0) + 1)
    )
    db.commit()
    db.refresh(row)
    return _serialize_share(row)


@router.post("/{slug}/fork", status_code=status.HTTP_201_CREATED, summary="一键复刻实验卡片到我的 Orrery 讲堂继续推演")
def fork_share_to_session(
    slug: str,
    body: Optional[ShareForkRequest] = None,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_session),
):
    row = db.exec(select(SharedArtifact).where(SharedArtifact.slug == slug.strip().lower())).first()
    if not row:
        raise HTTPException(status_code=404, detail="该实验分享链接不存在或已失效")

    created_at = utc_now()
    source = {"slug": row.slug, "author_name": row.author_name, "version": row.version}
    if body and body.assignment_id is not None:
        # Resolve the class on the server. A public link alone never identifies
        # an assignment, even when the student has only one matching task.
        task = db.exec(
            select(ClassroomAssignment)
            .join(Classroom, Classroom.id == ClassroomAssignment.classroom_id)
            .join(ClassroomMember, ClassroomMember.classroom_id == Classroom.id)
            .where(
                ClassroomAssignment.id == body.assignment_id,
                ClassroomAssignment.teacher_id == Classroom.teacher_id,
                ClassroomAssignment.share_slug == row.slug,
                ClassroomAssignment.created_at <= created_at,
                ClassroomMember.student_id == user.id,
                ClassroomMember.joined_at <= created_at,
            )
        ).first()
        if (
            user.role != "student" or not task
            or (body.classroom_id is not None and task.classroom_id != body.classroom_id)
            # SQLite may reuse a deleted task's numeric id. Reject stale classroom links.
            or (body.assignment_created_at is not None and task.created_at.isoformat() != body.assignment_created_at)
        ):
            raise HTTPException(status_code=403, detail="任务已变更或无权打开，请刷新班级任务")
        source.update(assignment_id=task.id, classroom_id=task.classroom_id)
    elif body and (body.classroom_id is not None or body.assignment_created_at is not None):
        raise HTTPException(status_code=422, detail="班级实验需提供任务编号")

    payload = _safe_json(row.payload_json, {})
    if body and isinstance(body.payload_override, dict) and body.payload_override:
        payload = dict(body.payload_override)
    if body and body.verification_override is not None and isinstance(payload, dict):
        payload = {**payload, "verification": body.verification_override}
    effective_title = (body.title_override.strip() if body and body.title_override and body.title_override.strip() else row.title)
    plan = {
        "share_source": source,
        "nodes": [
            {"id": "n1-observe", "title": "观察初始条件与变化", "status": "current"},
            {"id": "n2-explain", "title": "用观察结果解释原因", "status": "upcoming"},
            {"id": "n3-transfer", "title": "换一个条件试一试", "status": "upcoming"},
        ],
        "edges": [
            {"from": "n1-observe", "to": "n2-explain"},
            {"from": "n2-explain", "to": "n3-transfer"},
        ],
    }

    ls = LearningSession(
        user_id=user.id,
        title=effective_title[:180],
        subject=row.subject,
        mode="teach",
        phase="teaching",
        plan_json=json.dumps(plan, ensure_ascii=False),
        current_node_id="n1-observe",
        created_at=created_at,
    )
    db.add(ls)
    db.flush()
    assert ls.id is not None

    if row.artifact_kind == "stem_scene":
        widget = {"kind": "stem_scene", "title": effective_title, "brief": effective_title, "scene": payload}
        mode_tag = "native_mafs"
    elif row.artifact_kind == "physics_scene":
        widget = {"kind": "physics_scene", "title": effective_title, "brief": effective_title, "scene": payload}
        mode_tag = "native_rk4"
    elif row.artifact_kind == "chemistry_scene":
        widget = {"kind": "chemistry_scene", "title": effective_title, "brief": effective_title, "scene": payload}
        mode_tag = "native_chemistry"
    else:
        widget = {
            "kind": "sandbox_demo",
            "skill": "interactive-sim-builder",
            "title": effective_title,
            "brief": effective_title,
            "artifact": payload,
        }
        mode_tag = "sandbox_fork"

    prompt = "先观察初始状态，再试着只改变一个条件。哪些地方发生了变化？哪些保持不变？"
    model_kind = payload.get("model_kind") if isinstance(payload, dict) else None
    if row.artifact_kind == "chemistry_scene" and model_kind == "equilibrium_shift":
        prompt = "保持温度和压强不变，只提高催化剂倍率。你预计达到平衡所需的时间和平衡转化率会怎样变化？试着用两组读数检验你的猜想。"
    elif row.artifact_kind == "chemistry_scene" and model_kind == "molecule_3d":
        prompt = "从不同方向观察分子。哪些原子在同一平面上？试着用键角说明你的判断。"
    elif row.artifact_kind == "stem_scene":
        prompt = "先选一段曲线，预测它的切线斜率会怎样变化。沿曲线移动切点，找出支持你判断的读数。"
    elif row.artifact_kind == "physics_scene":
        prompt = "先观察物体的运动，再只改变一个初始条件。比较两次运动中的速度变化，你能用受力情况解释吗？"

    db.add(
        LearningTurn(
            session_id=ls.id,
            role="assistant",
            phase="teaching",
            content_md=prompt,
            mode="share_fork",
        )
    )
    db.add(
        LearningTurn(
            session_id=ls.id,
            role="demo_artifact",
            phase="teaching",
            content_md="实验已就绪。",
            widget_json=json.dumps(widget, ensure_ascii=False),
            mode=mode_tag,
        )
    )
    db.exec(
        update(SharedArtifact)
        .where(SharedArtifact.id == row.id)
        .values(fork_count=func.coalesce(SharedArtifact.fork_count, 0) + 1)
    )
    db.commit()
    db.refresh(row)

    return {
        "session_id": ls.id,
        "slug": row.slug,
        "fork_count": row.fork_count,
        "title": ls.title,
    }
