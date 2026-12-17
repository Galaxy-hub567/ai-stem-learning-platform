import json
from pathlib import Path
import uuid
from typing import Optional
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile, status
from fastapi.responses import FileResponse
from sqlmodel import Session, select

from app.config import settings
from app.database import get_session
from app.deps import get_current_user, require_teacher
from app.llm.providers import get_effective_llm_config
from app.models import (
    AsyncTask,
    CurriculumChapter,
    ProvinceProfile,
    Question,
    Quiz,
    Resource,
    Textbook,
    User,
    WrongQuestion,
)
from app.schemas import (
    ResourceAIGuideRequest,
    ResourceDetailOut,
    ResourceFetchUrlRequest,
    ResourceLinkCreate,
    ResourceSummaryOut,
    ResourceTextCreate,
    ResourceUpdate,
)
from app.seed_open_directory import OPEN_RESOURCE_DIRECTORY
from app.services.file_parser import save_and_extract_upload
from app.services.importers import fetch_url_article

router = APIRouter(prefix="/api/resources", tags=["Learning Resources"])

VALID_SUBJECTS = {"math", "physics", "chemistry"}
VALID_FILE_RESOURCE_TYPES = {"lecture", "exam_paper", "homework"}


def _split_tags(raw: str) -> list[str]:
    return [t.strip() for t in (raw or "").replace("，", ",").split(",") if t.strip()]


def _join_tags(tags: list[str]) -> str:
    seen: list[str] = []
    for t in tags:
        s = t.strip()
        if s and s not in seen:
            seen.append(s)
    joined = ",".join(seen)
    if len(joined) > 500:
        raise HTTPException(status_code=422, detail="知识点标签总长度不能超过 500 个字符")
    return joined


def _resolve_upload_file(file_rel: Optional[str]) -> Optional[Path]:
    raw = (file_rel or "").strip()
    if not raw:
        return None
    uploads_root = settings.upload_path.resolve()
    rel = Path(raw)
    if rel.is_absolute():
        candidate = rel.resolve()
    else:
        parts = rel.parts
        if parts and parts[0] == "uploads" and len(parts) > 1:
            candidate = (uploads_root / Path(*parts[1:])).resolve()
        else:
            candidate = (uploads_root / rel).resolve()
    if not candidate.is_relative_to(uploads_root) or candidate == uploads_root:
        return None
    return candidate


def _to_summary(r: Resource) -> ResourceSummaryOut:
    txt = r.extracted_text or ""
    preview = txt[:160] + ("..." if len(txt) > 160 else "")
    return ResourceSummaryOut(
        id=r.id,  # type: ignore[arg-type]
        teacher_id=r.teacher_id,
        title=r.title,
        resource_type=r.resource_type,
        subject=r.subject,
        province_code=r.province_code,
        chapter_id=r.chapter_id,
        source_origin=r.source_origin,
        knowledge_tags=_split_tags(r.knowledge_tags),
        description=r.description,
        original_filename=r.original_filename,
        source_url=r.source_url,
        text_length=len(txt),
        text_preview=preview,
        created_at=r.created_at,
    )


def _to_detail(r: Resource) -> ResourceDetailOut:
    base = _to_summary(r)
    return ResourceDetailOut(**base.model_dump(), extracted_text=r.extracted_text)


def _assert_province(session: Session, code: str) -> str:
    upper = code.strip().upper()
    if not session.get(ProvinceProfile, upper):
        raise HTTPException(status_code=400, detail=f"无效的省份代码：{code}")
    return upper


def _assert_chapter(session: Session, chapter_id: Optional[int]) -> None:
    if chapter_id is not None and not session.get(CurriculumChapter, chapter_id):
        raise HTTPException(status_code=404, detail=f"指定的教材章节不存在：{chapter_id}")


@router.get("", response_model=list[ResourceSummaryOut], summary="按省份/学科/类型/知识点筛选学习资源")
def list_resources(
    subject: Optional[str] = Query(default=None, description="math | physics | chemistry"),
    province_code: Optional[str] = Query(default=None, description="省份代码，匹配该省 + ALL 通用资源"),
    resource_type: Optional[str] = Query(default=None, description="lecture | exam_paper | homework | blog | video"),
    knowledge_tag: Optional[str] = Query(default=None, description="知识点关键词"),
    q: Optional[str] = Query(default=None, description="标题或简介搜索"),
    _user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    stmt = select(Resource).order_by(Resource.created_at.desc(), Resource.id.desc())
    if subject:
        stmt = stmt.where(Resource.subject == subject.strip().lower())
    if resource_type:
        stmt = stmt.where(Resource.resource_type == resource_type.strip().lower())
    if province_code:
        upper = province_code.strip().upper()
        if upper != "ALL":
            stmt = stmt.where(Resource.province_code.in_([upper, "ALL"]))

    rows = session.exec(stmt).all()

    if knowledge_tag and knowledge_tag.strip():
        kw = knowledge_tag.strip().lower()
        rows = [r for r in rows if kw in (r.knowledge_tags or "").lower()]
    if q and q.strip():
        kw = q.strip().lower()
        rows = [
            r
            for r in rows
            if kw in r.title.lower()
            or kw in (r.description or "").lower()
            or kw in (r.knowledge_tags or "").lower()
        ]

    return [_to_summary(r) for r in rows]


@router.get("/open-directory", summary="获取权威免费公开学习平台与公开课资源导航（带真实出处）")
def list_open_resource_directory(
    subject: Optional[str] = Query(default=None),
    province_code: Optional[str] = Query(default=None),
    category: Optional[str] = Query(default=None),
    q: Optional[str] = Query(default=None),
    _user: User = Depends(get_current_user),
):
    items = list(OPEN_RESOURCE_DIRECTORY)
    if subject:
        s = subject.strip().lower()
        items = [it for it in items if it["subject"] == s]
    if province_code and province_code.strip().upper() != "ALL":
        p = province_code.strip().upper()
        items = [it for it in items if it["province_code"] in (p, "ALL")]
    if category and category.strip():
        c = category.strip()
        items = [it for it in items if it["category"] == c]
    if q and q.strip():
        kw = q.strip().lower()
        items = [
            it
            for it in items
            if kw in it["title"].lower()
            or kw in it["description"].lower()
            or kw in it["platform"].lower()
            or any(kw in t.lower() for t in it["knowledge_tags"])
        ]
    return items


@router.get("/feed", summary="按学科、目标考区与个人薄弱点动态推送个性化学习资源、讲义、公开课与专题卷")
def get_dynamic_resource_feed(
    subject: Optional[str] = Query(default=None, description="math | physics | chemistry"),
    province_code: Optional[str] = Query(default=None),
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    sub = subject.strip().lower() if subject and subject.strip() else None
    prov = (province_code or user.province_code or "ALL").strip().upper()
    prov_profile = session.get(ProvinceProfile, prov)
    prov_name = prov_profile.name if prov_profile else prov

    weak_kps: list[str] = []
    if user.role == "student":
        w_rows = session.exec(
            select(WrongQuestion, Question, Quiz)
            .join(Question, WrongQuestion.question_id == Question.id)
            .join(Quiz, Question.quiz_id == Quiz.id)
            .where(WrongQuestion.student_id == user.id, WrongQuestion.mastered == False)  # noqa: E712
        ).all()
        for _w, q, qz in w_rows:
            if sub and qz.subject != sub:
                continue
            if q.knowledge_point not in weak_kps:
                weak_kps.append(q.knowledge_point)

    r_stmt = select(Resource).order_by(Resource.created_at.desc())
    if sub:
        r_stmt = r_stmt.where(Resource.subject == sub)
    all_res = session.exec(r_stmt).all()
    pushed_resources = []
    for r in all_res:
        tags_low = (r.knowledge_tags or "").lower()
        reason = "课标同步精讲"
        score = 1
        if any(kp.lower() in tags_low for kp in weak_kps):
            reason = "薄弱考点靶向推送"
            score = 4
        elif r.province_code == prov and prov != "ALL":
            reason = f"{prov_name.split('（')[0]}高频专推"
            score = 3
        elif r.extracted_text:
            reason = "站内公式讲义"
            score = 2
        pushed_resources.append((score, reason, r))
    pushed_resources.sort(key=lambda x: (-x[0], -(x[2].id or 0)))

    open_items = [
        it
        for it in OPEN_RESOURCE_DIRECTORY
        if (not sub or it["subject"] == sub) and (prov == "ALL" or it["province_code"] in (prov, "ALL"))
    ][:8]

    q_stmt = select(Quiz).where(Quiz.status == "published").order_by(Quiz.id.desc())
    if sub:
        q_stmt = q_stmt.where(Quiz.subject == sub)
    quizzes = session.exec(q_stmt).all()
    quizzes.sort(key=lambda qz: (0 if qz.province_code == prov else 1, -(qz.id or 0)))

    tb_stmt = select(Textbook).order_by(Textbook.is_public.desc(), Textbook.created_at.desc())
    if sub:
        tb_stmt = tb_stmt.where(Textbook.subject == sub)
    tbs = [t for t in session.exec(tb_stmt).all() if t.is_public or t.owner_id == user.id]

    return {
        "subject": sub or "all",
        "province_code": prov,
        "province_name": prov_name,
        "weak_knowledge_points": weak_kps[:6],
        "handbooks": [
            {
                **_to_summary(r).model_dump(),
                "push_reason": reason,
            }
            for _s, reason, r in pushed_resources[:12]
        ],
        "open_platforms": open_items,
        "recommended_quizzes": [
            {
                "id": qz.id,
                "title": qz.title,
                "subject": qz.subject,
                "province_code": qz.province_code,
                "grade_hint": qz.grade_hint,
                "source_origin": qz.source_origin,
            }
            for qz in quizzes[:8]
        ],
        "textbooks": [
            {
                "id": t.id,
                "title": t.title,
                "subject": t.subject,
                "grade_hint": t.grade_hint,
                "source_origin": t.source_origin,
                "chapter_count": len(json.loads(t.chapters_json or "[]")),
                "has_analysis": bool(t.analysis_json),
            }
            for t in tbs[:6]
        ],
    }


@router.post(
    "/fetch-url",
    response_model=ResourceDetailOut,
    status_code=status.HTTP_201_CREATED,
    summary="从公开教学网页 URL 一键抓取正文并入库（支持随后直接 AI 出题）",
)
def fetch_url_resource(
    body: ResourceFetchUrlRequest,
    teacher: User = Depends(require_teacher),
    session: Session = Depends(get_session),
):
    prov = _assert_province(session, body.province_code)
    _assert_chapter(session, body.chapter_id)
    joined_tags = _join_tags(body.knowledge_tags)
    page_title, extracted = fetch_url_article(body.url)
    final_title = (body.title or page_title or "网页抓取学习资料").strip()[:200]
    rec = Resource(
        teacher_id=teacher.id,
        title=final_title,
        resource_type=body.resource_type,
        subject=body.subject,
        province_code=prov,
        chapter_id=body.chapter_id,
        source_origin="公开网页一键抓取",
        knowledge_tags=joined_tags,
        description=body.description.strip() or f"抓取自公开网页：{body.url}",
        source_url=body.url.strip(),
        extracted_text=extracted,
    )
    session.add(rec)
    session.commit()
    session.refresh(rec)
    return _to_detail(rec)


@router.post(
    "/ai-generate-guide",
    status_code=status.HTTP_202_ACCEPTED,
    summary="零资料按「省份 + 教材章节」异步让 AI 生成高考专题复习讲义（HTTP 202 + task_id）",
)
def generate_ai_study_guide(
    body: ResourceAIGuideRequest,
    teacher: User = Depends(require_teacher),
    session: Session = Depends(get_session),
):
    prov = _assert_province(session, body.province_code)
    _assert_chapter(session, body.chapter_id)

    task_id = uuid.uuid4().hex
    payload = body.model_dump()
    payload["province_code"] = prov
    session.add(
        AsyncTask(
            id=task_id,
            user_id=teacher.id,
            task_type="generate_guide",
            status="queued",
            payload_json=json.dumps(payload, ensure_ascii=False),
        )
    )
    session.commit()
    return {
        "task_id": task_id,
        "status": "queued",
        "message": "AI 专题讲义生成任务已加入后台队列，请轮询 /api/tasks/{task_id}",
    }


@router.get("/{resource_id}", response_model=ResourceDetailOut, summary="查看单条学习资源详情与提取文本")
def get_resource(
    resource_id: int,
    _user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    row = session.get(Resource, resource_id)
    if not row:
        raise HTTPException(status_code=404, detail="学习资源不存在")
    return _to_detail(row)


@router.get("/{resource_id}/download", summary="安全下载上传的原始教学文件（历年卷/作业/讲义）")
def download_resource_file(
    resource_id: int,
    _user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    row = session.get(Resource, resource_id)
    if not row:
        raise HTTPException(status_code=404, detail="学习资源不存在")
    if not row.file_path:
        raise HTTPException(status_code=404, detail="该资源为外链或纯文本录入，无可供下载的物理原文件")

    target = _resolve_upload_file(row.file_path)
    if not target or not target.exists():
        raise HTTPException(status_code=404, detail="原文件不存在或已被清理")

    return FileResponse(
        path=str(target),
        filename=row.original_filename or target.name,
        media_type="application/octet-stream",
    )


@router.post(
    "/upload",
    response_model=ResourceDetailOut,
    status_code=status.HTTP_201_CREATED,
    summary="教师上传文件型资源（历年卷/作业/讲义，支持 TXT/MD/PDF/DOCX）",
)
async def upload_file_resource(
    file: UploadFile = File(...),
    title: str = Form(..., min_length=1, max_length=200),
    resource_type: str = Form(default="lecture"),
    subject: str = Form(...),
    province_code: str = Form(default="ALL"),
    knowledge_tags: str = Form(default=""),
    description: str = Form(default=""),
    teacher: User = Depends(require_teacher),
    session: Session = Depends(get_session),
):
    sub = subject.strip().lower()
    if sub not in VALID_SUBJECTS:
        raise HTTPException(status_code=400, detail=f"无效学科：{subject}（仅支持 math/physics/chemistry）")
    rtype = resource_type.strip().lower()
    if rtype not in VALID_FILE_RESOURCE_TYPES:
        raise HTTPException(status_code=400, detail=f"文件上传仅支持类型：{sorted(VALID_FILE_RESOURCE_TYPES)}")
    prov = _assert_province(session, province_code)
    joined_tags = _join_tags(_split_tags(knowledge_tags))

    cfg = get_effective_llm_config(session, teacher.id)
    rel_path, orig_name, extracted = await save_and_extract_upload(file, cfg=cfg)
    rec = Resource(
        teacher_id=teacher.id,
        title=title.strip(),
        resource_type=rtype,
        subject=sub,
        province_code=prov,
        knowledge_tags=joined_tags,
        description=description.strip(),
        file_path=rel_path,
        original_filename=orig_name,
        extracted_text=extracted,
    )
    session.add(rec)
    session.commit()
    session.refresh(rec)
    return _to_detail(rec)


@router.post(
    "/text",
    response_model=ResourceDetailOut,
    status_code=status.HTTP_201_CREATED,
    summary="教师直接录入文本资料或课程主题",
)
def create_text_resource(
    body: ResourceTextCreate,
    teacher: User = Depends(require_teacher),
    session: Session = Depends(get_session),
):
    prov = _assert_province(session, body.province_code)
    _assert_chapter(session, body.chapter_id)
    rec = Resource(
        teacher_id=teacher.id,
        title=body.title.strip(),
        resource_type=body.resource_type,
        subject=body.subject,
        province_code=prov,
        chapter_id=body.chapter_id,
        source_origin=body.source_origin.strip() or "教师文本录入",
        knowledge_tags=_join_tags(body.knowledge_tags),
        description=body.description.strip(),
        extracted_text=body.content_text.strip(),
    )
    session.add(rec)
    session.commit()
    session.refresh(rec)
    return _to_detail(rec)


@router.post(
    "/link",
    response_model=ResourceSummaryOut,
    status_code=status.HTTP_201_CREATED,
    summary="教师录入外链型拓展资源（知识点博客 / 讲解视频链接）",
)
def create_link_resource(
    body: ResourceLinkCreate,
    teacher: User = Depends(require_teacher),
    session: Session = Depends(get_session),
):
    prov = _assert_province(session, body.province_code)
    _assert_chapter(session, body.chapter_id)
    rec = Resource(
        teacher_id=teacher.id,
        title=body.title.strip(),
        resource_type=body.resource_type,
        subject=body.subject,
        province_code=prov,
        chapter_id=body.chapter_id,
        source_origin=body.source_origin.strip() or "公开网络资源",
        knowledge_tags=_join_tags(body.knowledge_tags),
        description=body.description.strip(),
        source_url=body.source_url,
    )
    session.add(rec)
    session.commit()
    session.refresh(rec)
    return _to_summary(rec)


@router.put("/{resource_id}", response_model=ResourceSummaryOut, summary="教师编辑学习资源元数据")
def update_resource(
    resource_id: int,
    body: ResourceUpdate,
    teacher: User = Depends(require_teacher),
    session: Session = Depends(get_session),
):
    rec = session.get(Resource, resource_id)
    if not rec:
        raise HTTPException(status_code=404, detail="学习资源不存在")
    if rec.teacher_id != teacher.id:
        raise HTTPException(status_code=403, detail="仅资源创建者可修改该资源")

    if body.title is not None:
        rec.title = body.title.strip()
    if body.subject is not None:
        rec.subject = body.subject
    if body.province_code is not None:
        rec.province_code = _assert_province(session, body.province_code)
    if body.knowledge_tags is not None:
        rec.knowledge_tags = _join_tags(body.knowledge_tags)
    if body.description is not None:
        rec.description = body.description.strip()
    if body.source_url is not None:
        s = body.source_url.strip()
        if s and not (s.startswith("http://") or s.startswith("https://")):
            raise HTTPException(status_code=400, detail="链接必须以 http:// 或 https:// 开头")
        rec.source_url = s or None

    session.add(rec)
    session.commit()
    session.refresh(rec)
    return _to_summary(rec)


@router.delete("/{resource_id}", summary="教师删除学习资源及对应上传文件")
def delete_resource(
    resource_id: int,
    teacher: User = Depends(require_teacher),
    session: Session = Depends(get_session),
):
    rec = session.get(Resource, resource_id)
    if not rec:
        raise HTTPException(status_code=404, detail="学习资源不存在")
    if rec.teacher_id != teacher.id:
        raise HTTPException(status_code=403, detail="仅资源创建者可删除该资源")

    file_rel = rec.file_path
    referencing_quizzes = session.exec(select(Quiz).where(Quiz.resource_id == resource_id)).all()
    for qz in referencing_quizzes:
        qz.resource_id = None
        session.add(qz)
    session.flush()

    session.delete(rec)
    session.commit()

    if file_rel:
        still_used = session.exec(select(Resource.id).where(Resource.file_path == file_rel).limit(1)).first()
        if not still_used:
            target = _resolve_upload_file(file_rel)
            if target and target.is_file():
                target.unlink(missing_ok=True)

    return {"deleted": True, "resource_id": resource_id}
