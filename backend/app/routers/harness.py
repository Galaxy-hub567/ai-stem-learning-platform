import json
import queue
import threading
import time
from typing import Literal, Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlmodel import Session, select

from app.database import engine, get_session
from app.deps import get_current_user
from app.llm.providers import get_effective_llm_config
from app.models import (
    CurriculumChapter,
    ExtractedConceptEdge,
    ExtractedConceptNode,
    LearningSession,
    LearningTurn,
    ProvinceProfile,
    Textbook,
    User,
    utc_now,
)
from app.services.file_parser import save_and_extract_upload
from app.services.harness_engine import (
    generate_plan_and_first_lesson,
    generate_prober_opening,
    generate_teacher_next_step,
    materialize_demo_widget,
    materialize_video_widget,
    run_extraction_pipeline,
)

router = APIRouter(prefix="/api/harness", tags=["LearnHarness Progressive Teaching & Personal Graph"])


class SessionCreateRequest(BaseModel):
    topic: str = Field(default="", max_length=2000)
    subject: Literal["math", "physics", "chemistry"] = "physics"
    mode: Literal["teach", "practice"] = "teach"
    textbook_id: Optional[int] = None
    chapter_index: Optional[int] = None
    skip_probe: bool = False
    defer_run: bool = False
    image_data_url: Optional[str] = Field(default=None, max_length=12_000_000)


class AnswerPayload(BaseModel):
    turn_id: int
    choice_id: Optional[str] = None
    text: Optional[str] = None
    thinking: Optional[str] = None


class SessionRespondRequest(BaseModel):
    message: str = Field(default="", max_length=3000)
    answer: Optional[AnswerPayload] = None
    request_demo: bool = False
    request_video: bool = False
    initial_run: bool = False
    image_data_url: Optional[str] = Field(default=None, max_length=12_000_000)
    allow_offline_fallback: bool = False


class ExtractTextRequest(BaseModel):
    title: str = Field(min_length=2, max_length=120)
    subject: Literal["math", "physics", "chemistry"] = "physics"
    content: str = Field(min_length=20, max_length=200000)


def _safe_json(raw: str, default):
    try:
        return json.loads(raw) if raw else default
    except json.JSONDecodeError:
        return default


def _session_out(s: LearningSession, turns: Optional[list[LearningTurn]] = None) -> dict:
    plan = _safe_json(s.plan_json, {"nodes": [], "edges": []})
    out = {
        "id": s.id,
        "title": s.title,
        "subject": s.subject,
        "mode": s.mode,
        "phase": s.phase,
        "textbook_id": s.textbook_id,
        "chapter_index": s.chapter_index,
        "plan": plan,
        "current_node_id": s.current_node_id,
        "extracted_at": s.extracted_at.isoformat() if s.extracted_at else None,
        "created_at": s.created_at.isoformat(),
        "updated_at": s.updated_at.isoformat(),
    }
    if turns is not None:
        out["turns"] = [
            {
                "id": t.id,
                "role": t.role,
                "phase": t.phase,
                "content_md": t.content_md,
                "widget": _safe_json(t.widget_json, None),
                "mode": t.mode,
                "created_at": t.created_at.isoformat(),
            }
            for t in turns
        ]
    return out


def _load_source_excerpt(db: Session, textbook_id: Optional[int], chapter_index: Optional[int]) -> str:
    if not textbook_id:
        return ""
    tb = db.get(Textbook, textbook_id)
    if not tb:
        return ""
    chapters = _safe_json(tb.chapters_json, [])
    idx = chapter_index or 0
    if 0 <= idx < len(chapters):
        return str(chapters[idx].get("content") or "")[:3000]
    return (tb.raw_text or "")[:3000]


@router.get("/sessions", summary="获取当前用户的递进式学习会话列表")
def list_sessions(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_session),
):
    rows = db.exec(
        select(LearningSession)
        .where(LearningSession.user_id == user.id)
        .order_by(LearningSession.updated_at.desc())
    ).all()
    return [_session_out(r) for r in rows[:40]]


@router.post("/sessions", status_code=status.HTTP_201_CREATED, summary="开启一堂递进式 AI 课（Prober 摸底 -> Plan 路线图 -> Teacher 精讲）")
def create_session(
    body: SessionCreateRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_session),
):
    clean_topic = body.topic.strip()
    if len(clean_topic) < 2 and not body.image_data_url:
        raise HTTPException(status_code=400, detail="请输入想学习的知识点、题目，或直接粘贴/上传一道题目图片")

    prov = db.get(ProvinceProfile, user.province_code)
    prov_name = prov.name if prov else user.province_code
    cfg = get_effective_llm_config(db, user.id)
    excerpt = _load_source_excerpt(db, body.textbook_id, body.chapter_index)

    session_title = clean_topic[:180] if clean_topic else f"识图精讲 · { {'math':'高中数学','physics':'高中物理','chemistry':'高中化学'}.get(body.subject, '数理化') }"
    ls = LearningSession(
        user_id=user.id,
        title=session_title,
        subject=body.subject,
        mode=body.mode,
        phase="teaching" if body.skip_probe else "probing",
        textbook_id=body.textbook_id,
        chapter_index=body.chapter_index,
    )
    db.add(ls)
    db.commit()
    db.refresh(ls)
    assert ls.id is not None

    # Record user's opening prompt / pasted screenshot as Turn 0
    if body.image_data_url or body.defer_run:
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
        turns = db.exec(
            select(LearningTurn).where(LearningTurn.session_id == ls.id).order_by(LearningTurn.id.asc())
        ).all()
        return _session_out(ls, turns)

    if body.skip_probe:
        plan, lesson_md, widget, demo_brief, mode = generate_plan_and_first_lesson(
            cfg,
            topic=ls.title,
            subject=ls.subject,
            prov_name=prov_name,
            probe_summary="学生选择直接进入主线精讲",
            source_excerpt=excerpt,
            image_data_url=body.image_data_url,
        )
        ls.plan_json = json.dumps(plan, ensure_ascii=False)
        ls.current_node_id = plan["nodes"][0]["id"] if plan.get("nodes") else ""
        db.add(ls)
        db.add(
            LearningTurn(
                session_id=ls.id,
                role="assistant",
                phase="teaching",
                content_md=lesson_md,
                widget_json=json.dumps(widget, ensure_ascii=False),
                mode=mode,
            )
        )
        if demo_brief and cfg.source != "unconfigured":
            try:
                demo_w = materialize_demo_widget(
                    cfg,
                    subject=ls.subject,
                    title=demo_brief.get("title") or ls.title,
                    brief=demo_brief.get("brief") or ls.title,
                    explanation_md=lesson_md,
                    image_data_url=body.image_data_url,
                )
                db.add(
                    LearningTurn(
                        session_id=ls.id,
                        role="demo_artifact",
                        phase="teaching",
                        content_md=f"已调度技能 `interactive-sim-builder` 生成专属交互仿真：**{demo_w['title']}**",
                        widget_json=json.dumps(demo_w, ensure_ascii=False),
                        mode=demo_w["artifact"]["engine_mode"],
                    )
                )
            except ValueError as exc:
                db.add(
                    LearningTurn(
                        session_id=ls.id,
                        role="assistant",
                        phase="teaching",
                        content_md=f"动态交互仿真未生成：{exc}",
                        mode="skill_notice",
                    )
                )
    else:
        intro_md, probe_widget, mode = generate_prober_opening(
            cfg,
            topic=ls.title,
            subject=ls.subject,
            prov_name=prov_name,
            source_excerpt=excerpt,
            image_data_url=body.image_data_url,
        )
        db.add(
            LearningTurn(
                session_id=ls.id,
                role="assistant",
                phase="probing",
                content_md=intro_md,
                widget_json=json.dumps(probe_widget, ensure_ascii=False),
                mode=mode,
            )
        )

    db.commit()
    turns = db.exec(
        select(LearningTurn).where(LearningTurn.session_id == ls.id).order_by(LearningTurn.id.asc())
    ).all()
    return _session_out(ls, turns)


@router.get("/sessions/{session_id}", summary="获取单个递进式课堂详情、路线图与全部交互记录")
def get_session_detail(
    session_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_session),
):
    ls = db.get(LearningSession, session_id)
    if not ls or ls.user_id != user.id:
        raise HTTPException(status_code=404, detail="学习会话不存在")
    turns = db.exec(
        select(LearningTurn).where(LearningTurn.session_id == session_id).order_by(LearningTurn.id.asc())
    ).all()
    return _session_out(ls, turns)


@router.delete("/sessions/{session_id}", summary="删除学习会话")
def delete_session(
    session_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_session),
):
    ls = db.get(LearningSession, session_id)
    if not ls or ls.user_id != user.id:
        raise HTTPException(status_code=404, detail="学习会话不存在")
    for t in db.exec(select(LearningTurn).where(LearningTurn.session_id == session_id)).all():
        db.delete(t)
    db.flush()
    db.delete(ls)
    db.commit()
    return {"deleted": True, "id": session_id}


@router.post("/sessions/{session_id}/respond", summary="提交摸底答案、课堂测验答案或自由追问，驱动状态机递进与自主动态演示")
def respond_to_session(
    session_id: int,
    body: SessionRespondRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_session),
):
    ls = db.get(LearningSession, session_id)
    if not ls or ls.user_id != user.id:
        raise HTTPException(status_code=404, detail="学习会话不存在")

    prov = db.get(ProvinceProfile, user.province_code)
    prov_name = prov.name if prov else user.province_code
    cfg = get_effective_llm_config(db, user.id)
    excerpt = _load_source_excerpt(db, ls.textbook_id, ls.chapter_index)

    learner_summary = body.message.strip()

    # 1. If answering an inline quiz / explain widget, mark it answered & grade it
    if body.answer:
        target_turn = db.get(LearningTurn, body.answer.turn_id)
        if target_turn and target_turn.session_id == session_id:
            w = _safe_json(target_turn.widget_json, None)
            if isinstance(w, dict):
                if w.get("kind") == "quiz":
                    cid = (body.answer.choice_id or "idk").strip()
                    is_idk = cid == "idk"
                    is_correct = (not is_idk) and (cid == str(w.get("correct_id") or ""))
                    w["answered"] = {
                        "choice_id": cid,
                        "thinking": (body.answer.thinking or "").strip(),
                        "is_correct": is_correct,
                        "is_dont_know": is_idk,
                    }
                    target_turn.widget_json = json.dumps(w, ensure_ascii=False)
                    db.add(target_turn)
                    learner_summary = (
                        "我选择了「不太确定」，请从直觉起点帮我搭建。"
                        if is_idk
                        else f"我选择了选项 {cid.upper()}（{'答对了' if is_correct else '答错了'}）"
                        + (f"，我的思路：{body.answer.thinking.strip()}" if (body.answer.thinking or "").strip() else "")
                    )
                elif w.get("kind") == "explain":
                    txt = (body.answer.text or "").strip()
                    w["answered"] = {
                        "text": txt,
                        "verdict": "submitted",
                    }
                    target_turn.widget_json = json.dumps(w, ensure_ascii=False)
                    db.add(target_turn)
                    learner_summary = f"我的口述理解：{txt}"

    if not learner_summary and not body.request_demo and not body.request_video and not body.image_data_url:
        raise HTTPException(status_code=400, detail="请输入回复、作答交互卡片，或粘贴一张题目/草稿图片")

    if learner_summary or body.image_data_url:
        db.add(
            LearningTurn(
                session_id=session_id,
                role="user",
                phase=ls.phase,
                content_md=learner_summary or "（上传了一张图片，请识图并解答/点评）",
                widget_json=json.dumps({"kind": "user_image", "image_data_url": body.image_data_url}, ensure_ascii=False)
                if body.image_data_url
                else "",
                mode="user",
            )
        )
        db.flush()

    # 2. State machine transition
    if ls.phase == "probing":
        plan, lesson_md, widget, demo_brief, mode = generate_plan_and_first_lesson(
            cfg,
            topic=ls.title,
            subject=ls.subject,
            prov_name=prov_name,
            probe_summary=learner_summary,
            source_excerpt=excerpt,
            image_data_url=body.image_data_url,
        )
        ls.phase = "teaching"
        ls.plan_json = json.dumps(plan, ensure_ascii=False)
        ls.current_node_id = plan["nodes"][0]["id"] if plan.get("nodes") else ""
        ls.updated_at = utc_now()
        db.add(ls)

        db.add(
            LearningTurn(
                session_id=session_id,
                role="assistant",
                phase="teaching",
                content_md=lesson_md,
                widget_json=json.dumps(widget, ensure_ascii=False),
                mode=mode,
            )
        )
        if demo_brief and (cfg.source != "unconfigured" or body.allow_offline_fallback):
            try:
                demo_w = materialize_demo_widget(
                    cfg,
                    subject=ls.subject,
                    title=demo_brief.get("title") or ls.title,
                    brief=demo_brief.get("brief") or ls.title,
                    explanation_md=lesson_md,
                    allow_offline_fallback=body.allow_offline_fallback,
                )
                db.add(
                    LearningTurn(
                        session_id=session_id,
                        role="demo_artifact",
                        phase="teaching",
                        content_md=f"已调度技能 `interactive-sim-builder` 生成专属交互仿真：**{demo_w['title']}**",
                        widget_json=json.dumps(demo_w, ensure_ascii=False),
                        mode=demo_w["artifact"]["engine_mode"],
                    )
                )
            except ValueError as exc:
                db.add(
                    LearningTurn(
                        session_id=session_id,
                        role="assistant",
                        phase="teaching",
                        content_md=f"动态交互仿真未生成：{exc}",
                        mode="skill_notice",
                    )
                )
    else:
        plan = _safe_json(ls.plan_json, {"nodes": [], "edges": []})
        nodes = plan.get("nodes") or []
        cur_idx = next((i for i, n in enumerate(nodes) if n.get("id") == ls.current_node_id), 0)
        current_node = nodes[cur_idx] if nodes else {"id": "n1", "title": ls.title, "status": "current"}
        next_node = nodes[cur_idx + 1] if cur_idx + 1 < len(nodes) else None

        prior_turns = db.exec(
            select(LearningTurn).where(LearningTurn.session_id == session_id).order_by(LearningTurn.id.asc())
        ).all()
        recent_hist = [{"role": t.role if t.role in {"user", "assistant"} else "assistant", "content": t.content_md} for t in prior_turns[-6:]]

        reply_md, next_widget, demo_brief, advance, mode = generate_teacher_next_step(
            cfg,
            topic=ls.title,
            subject=ls.subject,
            prov_name=prov_name,
            plan=plan,
            current_node=current_node,
            next_node=next_node,
            learner_input=learner_summary or ("请识别我粘贴的图片并精准讲解" if body.image_data_url else "请为我动态演示这一步的运动/变化过程"),
            recent_history=recent_hist,
            request_demo=body.request_demo,
            allow_offline_fallback=body.allow_offline_fallback,
            image_data_url=body.image_data_url,
        )

        if advance and nodes:
            nodes[cur_idx]["status"] = "mastered"
            if next_node is not None:
                nodes[cur_idx + 1]["status"] = "current"
                ls.current_node_id = next_node["id"]
            else:
                ls.phase = "completed"
            plan["nodes"] = nodes
            ls.plan_json = json.dumps(plan, ensure_ascii=False)

        ls.updated_at = utc_now()
        db.add(ls)

        db.add(
            LearningTurn(
                session_id=session_id,
                role="assistant",
                phase=ls.phase,
                content_md=reply_md,
                widget_json=json.dumps(next_widget, ensure_ascii=False) if next_widget else "",
                mode=mode,
            )
        )

        if demo_brief and (cfg.source != "unconfigured" or body.allow_offline_fallback):
            try:
                demo_w = materialize_demo_widget(
                    cfg,
                    subject=ls.subject,
                    title=demo_brief.get("title") or current_node["title"],
                    brief=demo_brief.get("brief") or f"{ls.title} {learner_summary}",
                    explanation_md=reply_md,
                    allow_offline_fallback=body.allow_offline_fallback,
                    image_data_url=body.image_data_url,
                )
                db.add(
                    LearningTurn(
                        session_id=session_id,
                        role="demo_artifact",
                        phase=ls.phase,
                        content_md=f"已调度技能 `interactive-sim-builder` 生成专属交互仿真：**{demo_w['title']}**",
                        widget_json=json.dumps(demo_w, ensure_ascii=False),
                        mode=demo_w["artifact"]["engine_mode"],
                    )
                )
            except ValueError as exc:
                db.add(
                    LearningTurn(
                        session_id=session_id,
                        role="assistant",
                        phase=ls.phase,
                        content_md=f"动态交互仿真未生成：{exc}",
                        mode="skill_notice",
                    )
                )

        if body.request_video:
            try:
                vid_w = materialize_video_widget(
                    cfg,
                    subject=ls.subject,
                    problem_text=f"{ls.title}\n{learner_summary}".strip(),
                    solution_md=reply_md,
                    allow_offline_fallback=body.allow_offline_fallback,
                    image_data_url=body.image_data_url,
                )
                db.add(
                    LearningTurn(
                        session_id=session_id,
                        role="demo_artifact",
                        phase=ls.phase,
                        content_md=f"已调度技能 `explainer-video-director` 生成分镜讲解视频：**{vid_w['title']}**",
                        widget_json=json.dumps(vid_w, ensure_ascii=False),
                        mode=vid_w["artifact"]["engine_mode"],
                    )
                )
            except ValueError as exc:
                db.add(
                    LearningTurn(
                        session_id=session_id,
                        role="assistant",
                        phase=ls.phase,
                        content_md=f"分镜讲解视频未生成：{exc}",
                        mode="skill_notice",
                    )
                )

        # Auto-extract propositions ONLY when real learning progressed (never on unconfigured/error turns!)
        teacher_turns = [t for t in prior_turns if t.role == "assistant" and t.phase == "teaching"]
        if mode not in {"unconfigured", "llm_error"} and (advance or ls.phase == "completed") and (len(teacher_turns) >= 1 or ls.phase == "completed") and ls.extracted_at is None:
            prose = "\n\n".join([*(t.content_md for t in teacher_turns), reply_md])
            ext_res = run_extraction_pipeline(
                db,
                cfg,
                user_id=user.id,
                subject=ls.subject,
                cluster_label=ls.title,
                source_type="session",
                source_ref=f"session:{session_id}",
                prose_text=prose,
            )
            ls.extracted_at = utc_now()
            db.add(ls)
            if ext_res.get("added_nodes", 0) > 0:
                db.add(
                    LearningTurn(
                        session_id=session_id,
                        role="assistant",
                        phase=ls.phase,
                        content_md=(
                            f"已自动调用技能 `knowledge-chain-extractor`（Extractor → Auditor → Merger），"
                            f"将本节学到的 **{ext_res['added_nodes']} 个命题节点** 与 **{ext_res['added_edges']} 条推理链** "
                            f"沉淀点亮至你的个人知识星图。"
                        ),
                        mode="knowledge-chain-extractor",
                    )
                )

    db.commit()
    turns = db.exec(
        select(LearningTurn).where(LearningTurn.session_id == session_id).order_by(LearningTurn.id.asc())
    ).all()
    return _session_out(ls, turns)


@router.post("/sessions/{session_id}/stream", summary="ChatGPT 级 SSE 流式课堂执行：实时推送思考过程、技能调度进度、正文流与最终结果")
def stream_session_turn(
    session_id: int,
    body: SessionRespondRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_session),
):
    ls_check = db.get(LearningSession, session_id)
    if not ls_check or ls_check.user_id != user.id:
        raise HTTPException(status_code=404, detail="学习会话不存在")

    user_id = user.id
    user_prov_code = user.province_code
    bind_engine = db.get_bind()

    def _sse(event: str, data: dict) -> str:
        return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"

    def generator():
        q: queue.Queue = queue.Queue()
        t0 = time.monotonic()

        def emit(ev: str, payload: dict) -> None:
            q.put((ev, {**payload, "elapsed_s": round(time.monotonic() - t0, 1)}))

        def worker() -> None:
            try:
                with Session(bind_engine) as sdb:
                    ls = sdb.get(LearningSession, session_id)
                    if not ls:
                        emit("error", {"message": "学习会话不存在"})
                        return
                    prov = sdb.get(ProvinceProfile, user_prov_code)
                    prov_name = prov.name if prov else user_prov_code
                    cfg = get_effective_llm_config(sdb, user_id)
                    excerpt = _load_source_excerpt(sdb, ls.textbook_id, ls.chapter_index)
                    model_lbl = f"{cfg.provider}/{cfg.model_name}" if cfg.source != "unconfigured" else "未连接模型"

                    # Case A: Opening turn after instant defer_run navigation
                    if body.initial_run:
                        existing_turns = sdb.exec(
                            select(LearningTurn).where(LearningTurn.session_id == session_id).order_by(LearningTurn.id.asc())
                        ).all()
                        # Idempotency: if assistant already replied, just return current session
                        if any(t.role == "assistant" for t in existing_turns):
                            emit("session", _session_out(ls, existing_turns))
                            return

                        opening_img: Optional[str] = body.image_data_url
                        opening_text = ls.title
                        if existing_turns and existing_turns[0].role == "user":
                            opening_text = existing_turns[0].content_md or ls.title
                            w0 = _safe_json(existing_turns[0].widget_json, None)
                            if not opening_img and isinstance(w0, dict) and w0.get("kind") == "user_image":
                                opening_img = w0.get("image_data_url")

                        if ls.phase == "teaching":
                            emit("status", {
                                "stage": "plan",
                                "label": f"已连接 {model_lbl}，正在{'识图读题并' if opening_img else ''}规划学习路线与精讲…",
                                "detail": opening_text[:60],
                            })
                            plan, lesson_md, widget, demo_brief, mode = generate_plan_and_first_lesson(
                                cfg,
                                topic=opening_text,
                                subject=ls.subject,
                                prov_name=prov_name,
                                probe_summary="学生选择直接进入主线精讲",
                                source_excerpt=excerpt,
                                image_data_url=opening_img,
                                on_event=emit,
                            )
                            ls.plan_json = json.dumps(plan, ensure_ascii=False)
                            ls.current_node_id = plan["nodes"][0]["id"] if plan.get("nodes") else ""
                            ls.updated_at = utc_now()
                            sdb.add(ls)
                            sdb.add(
                                LearningTurn(
                                    session_id=session_id,
                                    role="assistant",
                                    phase="teaching",
                                    content_md=lesson_md,
                                    widget_json=json.dumps(widget, ensure_ascii=False),
                                    mode=mode,
                                )
                            )
                            sdb.commit()
                            # Push intermediate session immediately so user can read lesson_md while simulation builds!
                            mid_turns = sdb.exec(
                                select(LearningTurn).where(LearningTurn.session_id == session_id).order_by(LearningTurn.id.asc())
                            ).all()
                            emit("session", _session_out(ls, mid_turns))

                            if demo_brief and cfg.source != "unconfigured":
                                emit("status", {
                                    "stage": "demo",
                                    "label": f"已调度技能 interactive-sim-builder · 正在用 {cfg.model_name} 现场编写交互仿真…",
                                    "detail": demo_brief.get("title") or ls.title,
                                })
                                try:
                                    demo_w = materialize_demo_widget(
                                        cfg,
                                        subject=ls.subject,
                                        title=demo_brief.get("title") or ls.title,
                                        brief=demo_brief.get("brief") or opening_text,
                                        explanation_md=lesson_md,
                                        image_data_url=opening_img,
                                        on_event=emit,
                                    )
                                    sdb.add(
                                        LearningTurn(
                                            session_id=session_id,
                                            role="demo_artifact",
                                            phase="teaching",
                                            content_md=f"已调度技能 `interactive-sim-builder` 生成专属交互仿真：**{demo_w['title']}**",
                                            widget_json=json.dumps(demo_w, ensure_ascii=False),
                                            mode=demo_w["artifact"]["engine_mode"],
                                        )
                                    )
                                except ValueError as exc:
                                    sdb.add(
                                        LearningTurn(
                                            session_id=session_id,
                                            role="assistant",
                                            phase="teaching",
                                            content_md=f"动态交互仿真未生成：{exc}",
                                            mode="skill_notice",
                                        )
                                    )
                                sdb.commit()
                        else:
                            emit("status", {
                                "stage": "probe",
                                "label": f"已连接 {model_lbl}，正在{'识图并' if opening_img else ''}设计精准摸底探针…",
                                "detail": opening_text[:60],
                            })
                            intro_md, probe_widget, mode = generate_prober_opening(
                                cfg,
                                topic=opening_text,
                                subject=ls.subject,
                                prov_name=prov_name,
                                source_excerpt=excerpt,
                                image_data_url=opening_img,
                                on_event=emit,
                            )
                            sdb.add(
                                LearningTurn(
                                    session_id=session_id,
                                    role="assistant",
                                    phase="probing",
                                    content_md=intro_md,
                                    widget_json=json.dumps(probe_widget, ensure_ascii=False),
                                    mode=mode,
                                )
                            )
                            sdb.commit()

                        final_turns = sdb.exec(
                            select(LearningTurn).where(LearningTurn.session_id == session_id).order_by(LearningTurn.id.asc())
                        ).all()
                        emit("session", _session_out(ls, final_turns))
                        return

                    # Case B: Ongoing turn (answer / chat / paste image / demo / video)
                    learner_summary = body.message.strip()
                    if body.answer is not None:
                        target_turn = sdb.get(LearningTurn, body.answer.turn_id)
                        if target_turn and target_turn.session_id == session_id and target_turn.widget_json:
                            w = _safe_json(target_turn.widget_json, {})
                            if isinstance(w, dict):
                                if w.get("kind") == "quiz":
                                    cid = (body.answer.choice_id or "idk").lower()
                                    is_idk = cid in {"idk", "dont_know", "unknown"}
                                    is_correct = (not is_idk) and (cid == str(w.get("correct_id") or "").lower())
                                    w["answered"] = {
                                        "choice_id": cid,
                                        "thinking": (body.answer.thinking or "").strip(),
                                        "is_correct": is_correct,
                                        "is_dont_know": is_idk,
                                    }
                                    target_turn.widget_json = json.dumps(w, ensure_ascii=False)
                                    sdb.add(target_turn)
                                    learner_summary = (
                                        "我选择了「不太确定」，请从直觉起点帮我搭建。"
                                        if is_idk
                                        else f"我选择了选项 {cid.upper()}（{'答对了' if is_correct else '答错了'}）"
                                        + (f"，我的思路：{body.answer.thinking.strip()}" if (body.answer.thinking or "").strip() else "")
                                    )
                                elif w.get("kind") == "explain":
                                    txt = (body.answer.text or "").strip()
                                    w["answered"] = {"text": txt, "verdict": "submitted"}
                                    target_turn.widget_json = json.dumps(w, ensure_ascii=False)
                                    sdb.add(target_turn)
                                    learner_summary = f"我的口述理解：{txt}"

                    if not learner_summary and not body.request_demo and not body.request_video and not body.image_data_url:
                        emit("error", {"message": "请输入回复、作答交互卡片，或粘贴一张图片"})
                        return

                    if learner_summary or body.image_data_url:
                        sdb.add(
                            LearningTurn(
                                session_id=session_id,
                                role="user",
                                phase=ls.phase,
                                content_md=learner_summary or "（上传了一张图片，请识图并解答/点评）",
                                widget_json=(
                                    json.dumps({"kind": "user_image", "image_data_url": body.image_data_url}, ensure_ascii=False)
                                    if body.image_data_url
                                    else ""
                                ),
                                mode="user",
                            )
                        )
                        sdb.commit()
                        # Immediately push user turn to UI so user sees their own message + image right away!
                        u_turns = sdb.exec(
                            select(LearningTurn).where(LearningTurn.session_id == session_id).order_by(LearningTurn.id.asc())
                        ).all()
                        emit("session", _session_out(ls, u_turns))

                    if ls.phase == "probing":
                        emit("status", {
                            "stage": "plan",
                            "label": f"正在由 {model_lbl} 评估摸底结果并生成专属学习路线…",
                            "detail": learner_summary[:60],
                        })
                        plan, lesson_md, widget, demo_brief, mode = generate_plan_and_first_lesson(
                            cfg,
                            topic=ls.title,
                            subject=ls.subject,
                            prov_name=prov_name,
                            probe_summary=learner_summary,
                            source_excerpt=excerpt,
                            image_data_url=body.image_data_url,
                            on_event=emit,
                        )
                        ls.phase = "teaching"
                        ls.plan_json = json.dumps(plan, ensure_ascii=False)
                        ls.current_node_id = plan["nodes"][0]["id"] if plan.get("nodes") else ""
                        ls.updated_at = utc_now()
                        sdb.add(ls)
                        sdb.add(
                            LearningTurn(
                                session_id=session_id,
                                role="assistant",
                                phase="teaching",
                                content_md=lesson_md,
                                widget_json=json.dumps(widget, ensure_ascii=False),
                                mode=mode,
                            )
                        )
                        sdb.commit()
                        mid_turns = sdb.exec(
                            select(LearningTurn).where(LearningTurn.session_id == session_id).order_by(LearningTurn.id.asc())
                        ).all()
                        emit("session", _session_out(ls, mid_turns))

                        if demo_brief and (cfg.source != "unconfigured" or body.allow_offline_fallback):
                            emit("status", {
                                "stage": "demo",
                                "label": f"已调度技能 interactive-sim-builder · 正在编写动态交互仿真…",
                                "detail": demo_brief.get("title") or ls.title,
                            })
                            try:
                                demo_w = materialize_demo_widget(
                                    cfg,
                                    subject=ls.subject,
                                    title=demo_brief.get("title") or ls.title,
                                    brief=demo_brief.get("brief") or ls.title,
                                    explanation_md=lesson_md,
                                    allow_offline_fallback=body.allow_offline_fallback,
                                    image_data_url=body.image_data_url,
                                    on_event=emit,
                                )
                                sdb.add(
                                    LearningTurn(
                                        session_id=session_id,
                                        role="demo_artifact",
                                        phase="teaching",
                                        content_md=f"已调度技能 `interactive-sim-builder` 生成专属交互仿真：**{demo_w['title']}**",
                                        widget_json=json.dumps(demo_w, ensure_ascii=False),
                                        mode=demo_w["artifact"]["engine_mode"],
                                    )
                                )
                            except ValueError as exc:
                                sdb.add(
                                    LearningTurn(
                                        session_id=session_id,
                                        role="assistant",
                                        phase="teaching",
                                        content_md=f"动态交互仿真未生成：{exc}",
                                        mode="skill_notice",
                                    )
                                )
                            sdb.commit()
                    else:
                        plan = _safe_json(ls.plan_json, {"nodes": [], "edges": []})
                        nodes = plan.get("nodes") or []
                        cur_idx = next((i for i, n in enumerate(nodes) if n.get("id") == ls.current_node_id), 0)
                        current_node = nodes[cur_idx] if nodes else {"id": "n1", "title": ls.title, "status": "current"}
                        next_node = nodes[cur_idx + 1] if cur_idx + 1 < len(nodes) else None

                        prior_turns = sdb.exec(
                            select(LearningTurn).where(LearningTurn.session_id == session_id).order_by(LearningTurn.id.asc())
                        ).all()
                        recent_hist = [
                            {"role": t.role if t.role in {"user", "assistant"} else "assistant", "content": t.content_md}
                            for t in prior_turns[-6:]
                        ]

                        emit("status", {
                            "stage": "thinking",
                            "label": f"正在由 {model_lbl} 深度思考并回应你的消息…",
                            "detail": current_node["title"],
                        })
                        reply_md, next_widget, demo_brief, advance, mode = generate_teacher_next_step(
                            cfg,
                            topic=ls.title,
                            subject=ls.subject,
                            prov_name=prov_name,
                            plan=plan,
                            current_node=current_node,
                            next_node=next_node,
                            learner_input=learner_summary or ("请识别我粘贴的图片并精准讲解" if body.image_data_url else "请为我动态演示这一步的运动/变化过程"),
                            recent_history=recent_hist,
                            request_demo=body.request_demo,
                            allow_offline_fallback=body.allow_offline_fallback,
                            image_data_url=body.image_data_url,
                            on_event=emit,
                        )

                        if advance and nodes:
                            nodes[cur_idx]["status"] = "mastered"
                            if next_node is not None:
                                nodes[cur_idx + 1]["status"] = "current"
                                ls.current_node_id = next_node["id"]
                            else:
                                ls.phase = "completed"
                            plan["nodes"] = nodes
                            ls.plan_json = json.dumps(plan, ensure_ascii=False)

                        ls.updated_at = utc_now()
                        sdb.add(ls)
                        sdb.add(
                            LearningTurn(
                                session_id=session_id,
                                role="assistant",
                                phase=ls.phase,
                                content_md=reply_md,
                                widget_json=json.dumps(next_widget, ensure_ascii=False) if next_widget else "",
                                mode=mode,
                            )
                        )
                        sdb.commit()
                        mid_turns = sdb.exec(
                            select(LearningTurn).where(LearningTurn.session_id == session_id).order_by(LearningTurn.id.asc())
                        ).all()
                        emit("session", _session_out(ls, mid_turns))

                        if demo_brief and (cfg.source != "unconfigured" or body.allow_offline_fallback):
                            emit("status", {
                                "stage": "demo",
                                "label": f"已调度技能 interactive-sim-builder · 正在编写定制交互仿真…",
                                "detail": demo_brief.get("title") or current_node["title"],
                            })
                            try:
                                demo_w = materialize_demo_widget(
                                    cfg,
                                    subject=ls.subject,
                                    title=demo_brief.get("title") or current_node["title"],
                                    brief=demo_brief.get("brief") or f"{ls.title} {learner_summary}",
                                    explanation_md=reply_md,
                                    allow_offline_fallback=body.allow_offline_fallback,
                                    image_data_url=body.image_data_url,
                                    on_event=emit,
                                )
                                sdb.add(
                                    LearningTurn(
                                        session_id=session_id,
                                        role="demo_artifact",
                                        phase=ls.phase,
                                        content_md=f"已调度技能 `interactive-sim-builder` 生成专属交互仿真：**{demo_w['title']}**",
                                        widget_json=json.dumps(demo_w, ensure_ascii=False),
                                        mode=demo_w["artifact"]["engine_mode"],
                                    )
                                )
                            except ValueError as exc:
                                sdb.add(
                                    LearningTurn(
                                        session_id=session_id,
                                        role="assistant",
                                        phase=ls.phase,
                                        content_md=f"动态交互仿真未生成：{exc}",
                                        mode="skill_notice",
                                    )
                                )
                            sdb.commit()

                        if body.request_video:
                            emit("status", {
                                "stage": "video",
                                "label": "已调度技能 explainer-video-director · 正在规划分镜与 Manim 脚本…",
                                "detail": ls.title,
                            })
                            try:
                                vid_w = materialize_video_widget(
                                    cfg,
                                    subject=ls.subject,
                                    problem_text=f"{ls.title}\n{learner_summary}".strip(),
                                    solution_md=reply_md,
                                    allow_offline_fallback=body.allow_offline_fallback,
                                    image_data_url=body.image_data_url,
                                )
                                sdb.add(
                                    LearningTurn(
                                        session_id=session_id,
                                        role="demo_artifact",
                                        phase=ls.phase,
                                        content_md=f"已调度技能 `explainer-video-director` 生成分镜讲解视频：**{vid_w['title']}**",
                                        widget_json=json.dumps(vid_w, ensure_ascii=False),
                                        mode=vid_w["artifact"]["engine_mode"],
                                    )
                                )
                            except ValueError as exc:
                                sdb.add(
                                    LearningTurn(
                                        session_id=session_id,
                                        role="assistant",
                                        phase=ls.phase,
                                        content_md=f"分镜讲解视频未生成：{exc}",
                                        mode="skill_notice",
                                    )
                                )
                            sdb.commit()

                        teacher_turns = [t for t in prior_turns if t.role == "assistant" and t.phase == "teaching"]
                        if mode not in {"unconfigured", "llm_error"} and (advance or ls.phase == "completed") and (len(teacher_turns) >= 1 or ls.phase == "completed") and ls.extracted_at is None:
                            emit("status", {
                                "stage": "extract",
                                "label": "学习推进完成 · 正在自动沉淀命题与推理链至个人星图…",
                                "detail": "knowledge-chain-extractor",
                            })
                            prose = "\n\n".join([*(t.content_md for t in teacher_turns), reply_md])
                            ext_res = run_extraction_pipeline(
                                sdb,
                                cfg,
                                user_id=user_id,
                                subject=ls.subject,
                                cluster_label=ls.title,
                                source_type="session",
                                source_ref=f"session:{session_id}",
                                prose_text=prose,
                            )
                            ls.extracted_at = utc_now()
                            sdb.add(ls)
                            if ext_res.get("added_nodes", 0) > 0:
                                sdb.add(
                                    LearningTurn(
                                        session_id=session_id,
                                        role="assistant",
                                        phase=ls.phase,
                                        content_md=(
                                            f"已自动调用技能 `knowledge-chain-extractor`（Extractor → Auditor → Merger），"
                                            f"将本节学到的 **{ext_res['added_nodes']} 个命题节点** 与 **{ext_res['added_edges']} 条推理链** "
                                            f"沉淀点亮至你的个人知识星图。"
                                        ),
                                        mode="knowledge-chain-extractor",
                                    )
                                )
                            sdb.commit()

                    final_turns = sdb.exec(
                        select(LearningTurn).where(LearningTurn.session_id == session_id).order_by(LearningTurn.id.asc())
                    ).all()
                    emit("session", _session_out(ls, final_turns))
            except Exception as exc:
                emit("error", {"message": str(exc)})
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
        select(LearningTurn)
        .where(LearningTurn.session_id == session_id, LearningTurn.role == "assistant")
        .order_by(LearningTurn.id.asc())
    ).all()
    prose = "\n\n".join(t.content_md for t in turns if t.content_md.strip()) or ls.title
    cfg = get_effective_llm_config(db, user.id)
    res = run_extraction_pipeline(
        db,
        cfg,
        user_id=user.id,
        subject=ls.subject,
        cluster_label=ls.title,
        source_type="session",
        source_ref=f"session:{session_id}",
        prose_text=prose,
    )
    ls.extracted_at = utc_now()
    db.add(ls)
    db.commit()
    return res


@router.post("/extract-file", summary="Extract files: 上传任意 PDF/DOCX/TXT/MD 课本或笔记，自动抽取命题推理链长进星图")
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
    _, orig_name, extracted_text = await save_and_extract_upload(file)
    cluster_title = title.strip() or orig_name.rsplit(".", 1)[0]
    cfg = get_effective_llm_config(db, user.id)
    return run_extraction_pipeline(
        db,
        cfg,
        user_id=user.id,
        subject=sub,
        cluster_label=cluster_title,
        source_type="file",
        source_ref=orig_name,
        prose_text=extracted_text,
    )


@router.post("/extract-text", summary="粘贴文本/讲义直接抽取命题推理链到个人星图")
def extract_text_to_graph(
    body: ExtractTextRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_session),
):
    cfg = get_effective_llm_config(db, user.id)
    return run_extraction_pipeline(
        db,
        cfg,
        user_id=user.id,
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
    """
    Knowledge Constellation = OUTCOME of learning & extraction, NEVER pre-baked fake nodes.
    Returns ONLY propositions and premise->conclusion reasoning chains earned by this user.
    """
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
