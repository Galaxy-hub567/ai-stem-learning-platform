import asyncio
import json
from pathlib import Path
import threading
import time
from typing import Literal, Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlmodel import Session, select

from app.config import settings
from app.database import get_session
from app.deps import get_current_user
from app.llm.providers import format_user_llm_error, get_effective_llm_config
from app.models import (
    CurriculumChapter,
    ExtractedConceptEdge,
    ExtractedConceptNode,
    LearningEvidence,
    LearningSession,
    LearningTurn,
    User,
)
from app.services.file_parser import save_and_extract_upload
from app.services.harness_engine import run_extraction_pipeline
from app.services.personal_vault_service import pinned_chunk
from app.services.harness_runtime import (
    execute_harness_turn,
    serialize_session,
)
from app.services.learning_evidence import (
    TurnStreamBus,
    summarize_session_evidence,
)

router = APIRouter(prefix="/api/harness", tags=["Orrery Progressive Teaching & Personal Graph"])


class VaultAttachment(BaseModel):
    use_personal_vault: bool | None = None
    vault_item_id: str | None = None
    vault_chunk_id: str | None = None
    vault_excerpt: str | None = None

    def resolve_pin(self, db, uid):
        if self.vault_item_id is None and self.vault_chunk_id is None:
            return None
        pin = pinned_chunk(db, uid, self.vault_item_id, self.vault_chunk_id)
        if not pin:
            raise HTTPException(404, "引用的个人资料不存在或未授权")
        # Only server-side text may enter the prompt. Keep item-only pins at ordinal 1.
        return pin[1].id, self.vault_chunk_id


class SessionCreateRequest(VaultAttachment):
    plan_item_id: str | None = None
    topic: str = Field(default="", max_length=2000)
    subject: Literal["math", "physics", "chemistry"] = "physics"
    mode: Literal["teach", "practice"] = "teach"
    textbook_id: Optional[int] = None
    chapter_index: Optional[int] = None
    skip_probe: bool = False
    defer_run: bool = False
    image_data_url: Optional[str] = Field(default=None)


class AnswerPayload(BaseModel):
    turn_id: int
    choice_id: Optional[str] = None
    text: Optional[str] = None
    thinking: Optional[str] = None


class SessionRespondRequest(VaultAttachment):
    plan_item_id: str | None = None
    message: str = Field(default="", max_length=3000)
    answer: Optional[AnswerPayload] = None
    observation_summary: str = Field(default="", max_length=2000)
    request_demo: bool = False
    request_native_lab: bool = False
    request_video: bool = False
    initial_run: bool = False
    image_data_url: Optional[str] = Field(default=None)
    allow_offline_fallback: bool = False


class ExtractTextRequest(BaseModel):
    title: str = Field(min_length=2, max_length=120)
    subject: Literal["math", "physics", "chemistry"] = "physics"
    content: str = Field(min_length=20, max_length=200000)


class VerifyMathRequest(BaseModel):
    expr: str = Field(min_length=1, max_length=240)
    params: dict[str, float] = Field(default_factory=dict)
    claimed_derivative: Optional[str] = Field(default=None, max_length=240)
    claimed_critical_x: Optional[list[float]] = None
    domain: tuple[float, float] = (-6.0, 6.0)


class VerifyPhysicsRequest(BaseModel):
    model_kind: Literal["charged_particle_em", "incline_block_energy"]
    params: dict[str, float] = Field(default_factory=dict)
    claimed_radius: Optional[float] = None
    claimed_accel: Optional[float] = None


class VerifyChemistryRequest(BaseModel):
    model_kind: Literal["equilibrium_shift", "molecule_3d"]
    params: dict[str, float] = Field(default_factory=dict)
    molecule_id: Optional[str] = None
    claimed_conversion: Optional[float] = None
    claimed_angle_deg: Optional[float] = None


@router.get("/sessions", summary="获取当前用户的递进式学习会话列表")
def list_sessions(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_session),
):
    rows = db.exec(
        select(LearningSession)
        .where(LearningSession.user_id == user.id)
        .order_by(LearningSession.updated_at.desc(), LearningSession.id.desc())
        .limit(40)
    ).all()
    return [serialize_session(db, r, include_evidence=False) for r in rows]


@router.post("/sessions", status_code=status.HTTP_201_CREATED, summary="开启一堂递进式 AI 课（POE-T 摸底 -> 路线图 -> 原生实验与精讲）")
def create_session(
    body: SessionCreateRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_session),
):
    pin = body.resolve_pin(db, user.id)
    if body.plan_item_id:
        from app.services.study_plan_service import owned_task, start
        task = owned_task(db, user.id, body.plan_item_id)
        if task.kind == "concept_study":
            start(db, user.id, task.id)
            if task.session_id:
                lesson = db.get(LearningSession, task.session_id)
                if not lesson or lesson.user_id != user.id:
                    raise HTTPException(404, "任务课堂不存在")
                turns = db.exec(select(LearningTurn).where(LearningTurn.session_id == lesson.id).order_by(LearningTurn.id)).all()
                if body.use_personal_vault is not None:
                    lesson.use_personal_vault = body.use_personal_vault
                if pin:
                    lesson.pinned_vault_item_id, lesson.pinned_vault_chunk_id = pin
                if body.use_personal_vault is not None or pin:
                    db.commit()
                if body.defer_run or any(t.role == "assistant" for t in turns):
                    return serialize_session(db, lesson, turns)
                return execute_harness_turn(db, session_id=lesson.id, user_id=user.id, province_code=user.province_code,
                                            cfg=get_effective_llm_config(db, user.id), initial_run=True)[0]
    clean_topic = body.topic.strip()
    if len(clean_topic) < 2 and not body.image_data_url:
        raise HTTPException(status_code=400, detail="请输入想学习的知识点、题目，或直接粘贴/上传一道题目图片")

    session_title = (
        clean_topic[:180]
        if clean_topic
        else f"识图精讲 · { {'math': '高中数学', 'physics': '高中物理', 'chemistry': '高中化学'}.get(body.subject, '数理化') }"
    )
    ls = LearningSession(
        user_id=user.id,
        title=session_title,
        subject=body.subject,
        mode=body.mode,
        phase="teaching" if body.skip_probe else "probing",
        textbook_id=body.textbook_id,
        chapter_index=body.chapter_index,
        use_personal_vault=body.use_personal_vault,
        pinned_vault_item_id=pin[0] if pin else None,
        pinned_vault_chunk_id=pin[1] if pin else None,
    )
    db.add(ls)
    db.commit()
    db.refresh(ls)
    assert ls.id is not None

    # Record user's opening prompt / pasted screenshot as Turn 0
    if body.image_data_url or body.defer_run or clean_topic:
        db.add(
            LearningTurn(
                session_id=ls.id,
                role="user",
                phase=ls.phase,
                content_md=clean_topic or "请识别这张图片中的题目并带我逐步搞懂",
                widget_json=(
                    json.dumps({"kind": "user_image", "image_data_url": body.image_data_url}, ensure_ascii=False)
                    if body.image_data_url
                    else ""
                ),
                mode="user",
            )
        )
        db.commit()

    # Instant return (<30ms!) so frontend navigates immediately into /learn/:id and streams thinking live
    if body.defer_run:
        turns = list(
            db.exec(
                select(LearningTurn).where(LearningTurn.session_id == ls.id).order_by(LearningTurn.id.asc())
            ).all()
        )
        return serialize_session(db, ls, turns)

    cfg = get_effective_llm_config(db, user.id)
    out, _ = execute_harness_turn(
        db,
        session_id=ls.id,
        user_id=user.id,
        province_code=user.province_code,
        cfg=cfg,
        initial_run=True,
        image_data_url=body.image_data_url,
    )
    return out


@router.get("/sessions/{session_id}", summary="获取单个递进式课堂详情、路线图、POE-T 证据与全部交互记录")
def get_session_detail(
    session_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_session),
):
    ls = db.get(LearningSession, session_id)
    if not ls or ls.user_id != user.id:
        raise HTTPException(status_code=404, detail="学习会话不存在")
    turns = list(
        db.exec(
            select(LearningTurn).where(LearningTurn.session_id == session_id).order_by(LearningTurn.id.asc())
        ).all()
    )
    return serialize_session(db, ls, turns)


@router.get("/sessions/{session_id}/evidence", summary="获取单个课堂的 POE-T 掌握证据链汇总")
def get_session_evidence(
    session_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_session),
):
    ls = db.get(LearningSession, session_id)
    if not ls or ls.user_id != user.id:
        raise HTTPException(status_code=404, detail="学习会话不存在")
    return summarize_session_evidence(db, session_id)


@router.delete("/sessions/{session_id}", summary="删除学习会话")
def delete_session(
    session_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_session),
):
    ls = db.get(LearningSession, session_id)
    if not ls or ls.user_id != user.id:
        raise HTTPException(status_code=404, detail="学习会话不存在")
    for ev in db.exec(select(LearningEvidence).where(LearningEvidence.session_id == session_id)).all():
        db.delete(ev)
    for t in db.exec(select(LearningTurn).where(LearningTurn.session_id == session_id)).all():
        db.delete(t)
    db.flush()
    db.delete(ls)
    db.commit()
    return {"deleted": True, "id": session_id}


@router.post("/sessions/{session_id}/respond", summary="统一教学状态机（非流式）")
def respond_to_session(
    session_id: int,
    body: SessionRespondRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_session),
):
    ls = db.get(LearningSession, session_id)
    if not ls or ls.user_id != user.id:
        raise HTTPException(status_code=404, detail="学习会话不存在")
    pin = body.resolve_pin(db, user.id)
    cfg = get_effective_llm_config(db, user.id)
    try:
        out, _ = execute_harness_turn(
            db,
            session_id=session_id,
            user_id=user.id,
            province_code=user.province_code,
            cfg=cfg,
            message=body.message,
            answer=body.answer.model_dump() if body.answer else None,
            observation_summary=body.observation_summary,
            request_demo=body.request_demo,
            request_native_lab=body.request_native_lab,
            request_video=body.request_video,
            initial_run=body.initial_run,
            use_personal_vault=body.use_personal_vault,
            vault_pin=pin,
            image_data_url=body.image_data_url,
            allow_offline_fallback=body.allow_offline_fallback,
        )
        return out
    except ValueError as exc:
        raise HTTPException(
            status_code=400,
            detail=format_user_llm_error(exc, "请求参数不完整或无效，请检查后重试"),
        ) from exc


@router.post("/sessions/{session_id}/stream", summary="统一教学状态机（带序号零缓冲 SSE 实时流）")
async def stream_session_response(
    session_id: int,
    body: SessionRespondRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_session),
):
    ls_check = db.get(LearningSession, session_id)
    if not ls_check or ls_check.user_id != user.id:
        raise HTTPException(status_code=404, detail="学习会话不存在")

    pin = body.resolve_pin(db, user.id)
    user_id = user.id
    prov_code = user.province_code
    session_bind = db.get_bind()
    # The dependency lives until the last SSE byte. Capture only plain values
    # above and release its authentication/ownership read transaction now.
    db.rollback()

    def _sse(event: str, data: dict) -> str:
        return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"

    async def generator():
        loop = asyncio.get_running_loop()
        aq: asyncio.Queue[tuple[str, dict]] = asyncio.Queue()
        cancel_ev = threading.Event()
        t0 = time.monotonic()

        def push(ev: str, payload: dict) -> None:
            if cancel_ev.is_set():
                return
            try:
                loop.call_soon_threadsafe(aq.put_nowait, (ev, payload))
            except RuntimeError:
                pass

        def on_envelope(env: dict) -> None:
            payload = dict(env["data"]) if isinstance(env.get("data"), dict) else {"value": env.get("data")}
            payload["seq"] = env["seq"]
            payload["elapsed_s"] = round(time.monotonic() - t0, 1)
            push(env["type"], payload)

        bus = TurnStreamBus(sink=on_envelope)

        def worker() -> None:
            try:
                with Session(session_bind) as sdb:
                    cfg = get_effective_llm_config(sdb, user_id)
                    execute_harness_turn(
                        sdb,
                        session_id=session_id,
                        user_id=user_id,
                        province_code=prov_code,
                        cfg=cfg,
                        message=body.message,
                        answer=body.answer.model_dump() if body.answer else None,
                        observation_summary=body.observation_summary,
                        request_demo=body.request_demo,
                        request_native_lab=body.request_native_lab,
                        request_video=body.request_video,
                        initial_run=body.initial_run,
                        use_personal_vault=body.use_personal_vault,
                        vault_pin=pin,
                        image_data_url=body.image_data_url,
                        allow_offline_fallback=body.allow_offline_fallback,
                        bus=bus,
                        cancel_event=cancel_ev,
                    )
            except Exception as exc:
                bus.emit(
                    "error",
                    {"message": format_user_llm_error(exc, "实时讲解出现异常，请稍后重试或切换模型")},
                )
            finally:
                push("done", {"seq": bus.latest_seq + 1, "elapsed_s": round(time.monotonic() - t0, 1)})

        threading.Thread(target=worker, daemon=True).start()
        try:
            while True:
                try:
                    ev, payload = await asyncio.wait_for(aq.get(), timeout=0.5)
                    yield _sse(ev, payload)
                    if ev == "done":
                        break
                except asyncio.TimeoutError:
                    yield _sse("ping", {"elapsed_s": round(time.monotonic() - t0, 1)})
        finally:
            cancel_ev.set()

    return StreamingResponse(
        generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.post("/verify-math", summary="L1 SymPy + L2 NumPy 确定性单变量数学公式与极值验算")
def verify_math_expression(
    body: VerifyMathRequest,
    user: User = Depends(get_current_user),
):
    from app.services.stem_verifier import verify_single_variable_function

    return verify_single_variable_function(
        expr_str=body.expr,
        param_values=body.params or None,
        claimed_derivative=body.claimed_derivative,
        claimed_critical_x=body.claimed_critical_x,
        domain=body.domain,
    )


@router.post("/verify-physics", summary="L3 RK4 物理轨迹与守恒律残差验算")
def verify_physics_model(
    body: VerifyPhysicsRequest,
    user: User = Depends(get_current_user),
):
    from app.services.physics_verifier import verify_physics_scene

    return verify_physics_scene(
        model_kind=body.model_kind,
        params=body.params or None,
        claimed_radius=body.claimed_radius,
        claimed_accel=body.claimed_accel,
    )


@router.post("/verify-chemistry", summary="L3 化学平衡范特霍夫/质量守恒与 3D 分子键角验算")
def verify_chemistry_model(
    body: VerifyChemistryRequest,
    user: User = Depends(get_current_user),
):
    from app.services.chemistry_verifier import verify_chemistry_scene

    return verify_chemistry_scene(
        model_kind=body.model_kind,
        params=body.params or None,
        molecule_id=body.molecule_id,
        claimed_conversion=body.claimed_conversion,
        claimed_angle_deg=body.claimed_angle_deg,
    )


@router.post("/ocr-exam", summary="上传试卷照片或 PDF 自动识题拆题（LaTeX + 学科归类）")
async def ocr_exam_file(
    file: UploadFile = File(...),
    subject: str = Form(default=""),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_session),
):
    from app.services.exam_ocr import ocr_exam_upload

    cfg = get_effective_llm_config(db, user.id)
    db.rollback()
    return await ocr_exam_upload(file, cfg, subject_hint=subject.strip().lower() or None)


@router.post("/sessions/{session_id}/extract", summary="手动将当前课堂讲稿抽取为命题节点与推理链写入个人星图")
def extract_session_to_graph(
    session_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_session),
):
    ls = db.get(LearningSession, session_id)
    if not ls or ls.user_id != user.id:
        raise HTTPException(status_code=404, detail="学习会话不存在")
    turns = db.exec(
        select(LearningTurn.content_md)
        .where(LearningTurn.session_id == session_id, LearningTurn.role == "assistant")
        .order_by(LearningTurn.id.asc())
    ).all()
    prose = "\n\n".join(text for text in turns if text.strip()) or ls.title
    uid, subject, title = user.id, ls.subject, ls.title
    cfg = get_effective_llm_config(db, uid)
    db.rollback()
    res = run_extraction_pipeline(
        db,
        cfg,
        user_id=uid,
        subject=subject,
        cluster_label=title,
        source_type="session",
        source_ref=f"session:{session_id}",
        prose_text=prose,
        commit=False,
    )
    from app.models import utc_now

    # Publish the nodes and their lesson marker together. The lesson may
    # have been deleted during generation.
    ls = db.get(LearningSession, session_id, populate_existing=True, with_for_update=True)
    if not ls or ls.user_id != uid:
        db.rollback()
        raise HTTPException(status_code=404, detail="学习会话不存在")
    ls.extracted_at = utc_now()
    db.add(ls)
    db.commit()
    return res


@router.post("/extract-file", summary="上传课本或笔记（支持 PDF 含扫描版、DOCX、PPTX、TXT/MD/代码与图片）自动提炼知识图谱")
async def extract_file_to_graph(
    file: UploadFile = File(...),
    subject: str = Form(default="physics"),
    title: str = Form(default=""),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_session),
):
    sub = subject.strip().lower()
    if sub not in {"math", "physics", "chemistry"}:
        sub = "physics"
    uid = user.id
    cfg = get_effective_llm_config(db, uid)
    db.rollback()
    rel_path, orig_name, extracted_text = await save_and_extract_upload(file, cfg=cfg)
    try:
        cluster_title = title.strip() or orig_name.rsplit(".", 1)[0]
        return run_extraction_pipeline(
            db,
            cfg,
            user_id=uid,
            subject=sub,
            cluster_label=cluster_title,
            source_type="file",
            source_ref=orig_name,
            prose_text=extracted_text,
        )
    finally:
        if rel_path:
            (settings.upload_path.parent / rel_path).unlink(missing_ok=True)
            alt_path = settings.upload_path / Path(rel_path).name
            alt_path.unlink(missing_ok=True)


@router.post("/extract-text", summary="粘贴文本/讲义直接抽取命题推理链到个人星图")
def extract_text_to_graph(
    body: ExtractTextRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_session),
):
    uid = user.id
    cfg = get_effective_llm_config(db, uid)
    db.rollback()
    return run_extraction_pipeline(
        db,
        cfg,
        user_id=uid,
        subject=body.subject,
        cluster_label=body.title.strip(),
        source_type="file",
        source_ref=body.title.strip(),
        prose_text=body.content,
    )


@router.get("/graph", summary="获取当前用户真实学习与萃取沉淀出的个人知识星图（零预设假节点）")
def get_constellation_graph(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_session),
):
    personal_nodes = db.exec(
        select(ExtractedConceptNode)
        .where(ExtractedConceptNode.user_id == user.id)
        .order_by(ExtractedConceptNode.created_at.asc())
    ).all()
    personal_edges = db.exec(
        select(ExtractedConceptEdge).where(ExtractedConceptEdge.user_id == user.id)
    ).all()

    sub_cn = {"math": "高中数学", "physics": "高中物理", "chemistry": "高中化学"}
    nodes: list[dict] = []
    edges: list[dict] = []
    clusters: dict[str, dict] = {}

    for pn in personal_nodes:
        cid = f"ext:{pn.cluster_label or pn.subject}"
        if cid not in clusters:
            clusters[cid] = {
                "id": cid,
                "label": pn.cluster_label or f"{sub_cn.get(pn.subject, '')}个人星群",
                "subject": pn.subject,
                "source_type": pn.source_type,
                "members": [],
            }
        nid = f"p:{pn.slug}"
        nodes.append(
            {
                "id": nid,
                "label": pn.title,
                "statement": pn.statement,
                "subject": pn.subject,
                "cluster_id": cid,
                "source_type": pn.source_type,
                "source_ref": pn.source_ref,
                "mastery": pn.mastery,
            }
        )
        clusters[cid]["members"].append(nid)

    for pe in personal_edges:
        edges.append({"from": f"p:{pe.from_slug}", "to": f"p:{pe.to_slug}", "chain_id": pe.chain_id or "personal"})

    return {
        "nodes": nodes,
        "edges": edges,
        "clusters": list(clusters.values()),
        "stats": {
            "total_nodes": len(nodes),
            "personal_nodes": len(personal_nodes),
            "total_edges": len(edges),
            "cluster_count": len(clusters),
        },
    }


@router.get("/catalog", summary="可选高中学段考纲目录（独立于个人知识星图，仅供一键开课选材）")
def get_curriculum_catalog(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_session),
):
    chapters = db.exec(
        select(CurriculumChapter).order_by(CurriculumChapter.subject, CurriculumChapter.chapter_no)
    ).all()
    return {
        "chapters": [
            {
                "id": ch.id,
                "subject": ch.subject,
                "chapter_no": ch.chapter_no,
                "title": ch.title,
                "exam_tips": ch.exam_tips,
                "gaokao_weight": ch.gaokao_weight,
            }
            for ch in chapters
        ]
    }
