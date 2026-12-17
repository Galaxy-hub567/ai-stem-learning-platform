import json
from pathlib import Path
import re
from typing import Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile, status
from fastapi.responses import StreamingResponse
from sqlmodel import Session, select

from app.config import settings
from app.database import get_session
from app.deps import get_current_user
from app.llm.chatgpt_oauth import run_chatgpt_oauth_responses, stream_chatgpt_oauth_responses
from app.llm.codex_bridge import run_codex_cli_chat, stream_codex_cli_chat
from app.llm.providers import (
    create_chat_completion_compat,
    create_openai_client,
    format_user_llm_error,
    get_effective_llm_config,
)
from app.llm.service import chat_tutor_with_llm
from app.llm.validator import extract_and_parse_json
from app.models import ProvinceProfile, Textbook, TextbookLectureMessage, User
from app.schemas import (
    TextbookExplainRequest,
    TextbookImportLectureRequest,
    TextbookImportTextRequest,
    TextbookLectureMessageOut,
)
from app.services.file_parser import save_and_extract_upload

router = APIRouter(prefix="/api/textbooks", tags=["Full-Book Textbook Analysis & Live AI Lecturer"])

VALID_SUBJECTS = {"math", "physics", "chemistry"}
_CHAPTER_HEADING_RE = re.compile(
    r"^(?:#{1,3}\s+|第[一二三四五六七八九十百0-9]+[章节单元讲课]\s*[:：、.\s]?|Chapter\s+\d+[:.\s]?)(.+)$",
    re.IGNORECASE,
)


def parse_textbook_chapters(raw_text: str) -> list[dict]:
    """Automatically split imported textbook raw text into structured chapters."""
    lines = raw_text.replace("\r\n", "\n").split("\n")
    chapters: list[dict] = []
    cur_title = ""
    cur_lines: list[str] = []

    for ln in lines:
        stripped = ln.strip()
        m = _CHAPTER_HEADING_RE.match(stripped)
        if m and len(stripped) <= 90:
            if cur_lines and any(x.strip() for x in cur_lines):
                body = "\n".join(cur_lines).strip()
                chapters.append(
                    {
                        "index": len(chapters),
                        "title": cur_title or f"第 {len(chapters) + 1} 节 核心导学",
                        "summary": body.replace("\n", " ")[:120],
                        "content": body[:16000],
                    }
                )
            cur_title = stripped.lstrip("# ").strip()
            cur_lines = []
        else:
            cur_lines.append(ln)

    if cur_lines and any(x.strip() for x in cur_lines):
        body = "\n".join(cur_lines).strip()
        chapters.append(
            {
                "index": len(chapters),
                "title": cur_title or f"第 {len(chapters) + 1} 章 全书正文",
                "summary": body.replace("\n", " ")[:120],
                "content": body[:16000],
            }
        )

    # If the uploaded book had no explicit headings, chunk every ~2800 chars into logical sections
    if len(chapters) <= 1 and len(raw_text.strip()) > 3500:
        clean = raw_text.strip()
        chunk_size = 2800
        chapters = []
        for idx, start in enumerate(range(0, min(len(clean), 120000), chunk_size)):
            seg = clean[start : start + chunk_size].strip()
            first_line = next((x.strip()[:40] for x in seg.splitlines() if x.strip()), f"第 {idx + 1} 节")
            chapters.append(
                {
                    "index": idx,
                    "title": f"第 {idx + 1} 部分 · {first_line}",
                    "summary": seg.replace("\n", " ")[:120],
                    "content": seg,
                }
            )
    return chapters or [
        {
            "index": 0,
            "title": "第 1 章 课本正文",
            "summary": raw_text.strip()[:120],
            "content": raw_text.strip()[:16000],
        }
    ]


def _safe_json(raw: str, default):
    try:
        return json.loads(raw) if raw else default
    except json.JSONDecodeError:
        return default


def _resolve_owned_upload_path(file_rel: Optional[str]) -> Optional[Path]:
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


def _to_summary(tb: Textbook) -> dict:
    chapters = _safe_json(tb.chapters_json, [])
    analysis = _safe_json(tb.analysis_json, None)
    return {
        "id": tb.id,
        "owner_id": tb.owner_id,
        "is_public": tb.is_public,
        "title": tb.title,
        "subject": tb.subject,
        "province_code": tb.province_code,
        "grade_hint": tb.grade_hint,
        "source_origin": tb.source_origin,
        "original_filename": tb.original_filename,
        "chapter_count": len(chapters),
        "char_count": len(tb.raw_text or ""),
        "has_analysis": bool(analysis),
        "created_at": tb.created_at,
    }


def _to_detail(tb: Textbook) -> dict:
    return {
        **_to_summary(tb),
        "chapters": _safe_json(tb.chapters_json, []),
        "analysis": _safe_json(tb.analysis_json, None),
    }


def _build_local_book_analysis(tb: Textbook, chapters: list[dict], prov_name: str) -> dict:
    sub_cn = {"math": "高中数学", "physics": "高中物理", "chemistry": "高中化学"}.get(tb.subject, "高中数理化")
    formulas = re.findall(r"\$[^$\n]{2,80}\$", tb.raw_text or "")
    unique_formulas: list[str] = []
    for f in formulas:
        if f not in unique_formulas:
            unique_formulas.append(f)
        if len(unique_formulas) >= 8:
            break
    if not unique_formulas:
        unique_formulas = {
            "math": ["$f'(x)=0$", "$a+b\\ge 2\\sqrt{ab}$", "$\\frac{x^2}{a^2}+\\frac{y^2}{b^2}=1$"],
            "physics": ["$F_{\\text{合}}=ma$", "$W_{\\text{合}}=\\Delta E_k$", "$R=\\frac{mv}{qB}$"],
            "chemistry": ["$\\Delta H=E_{\\text{断}}-E_{\\text{成}}$", "$K_p=\\frac{p^c(C)}{p^a(A)}$", "$\\text{pH}=\\text{p}K_a$"],
        }.get(tb.subject, [])

    ch_weights = []
    for i, ch in enumerate(chapters[:12]):
        ch_weights.append(
            {
                "chapter_index": ch["index"],
                "title": ch["title"],
                "weight": "核心压轴" if i in {0, len(chapters) - 1} or len(ch["content"]) > 600 else "重点主干",
                "estimated_minutes": max(15, min(60, len(ch["content"]) // 45)),
                "focus": ch.get("summary", "")[:68],
            }
        )
    return {
        "overview": f"《{tb.title}》共切分出 {len(chapters)} 个结构化章节（全书约 {len(tb.raw_text)} 字），覆盖{sub_cn}核心概念推导、典型模型与高考高频应用，已结合「{prov_name}」考情完成知识主线梳理。",
        "difficulty_profile": "基础概念夯实 35% · 题型通法建模 40% · 压轴综合拔高 25%",
        "core_formulas": unique_formulas,
        "study_roadmap": [
            f"第一阶段（通读建模）：先逐章收听 AI 课本精讲，建立 {len(chapters)} 章核心公式与定理脉络。",
            "第二阶段（动态实验）：结合平台「学科可视化实验室」直观观察函数/力学/电磁/3D 分子变化规律。",
            f"第三阶段（分省冲刺）：针对{prov_name}高频考点完成对应章节测验与错题变式训练。",
        ],
        "chapter_weights": ch_weights,
        "exam_strategy": f"面向{prov_name}考区，建议重点攻克前两章基础建模与后半部分综合压轴章节，大题作答务必保留核心公式原始式以稳拿步骤分。",
        "mode": "demo_engine",
    }


def _build_demo_lecture(
    tb: Textbook,
    ch: dict,
    prov_name: str,
    style: str,
    question: str,
) -> str:
    style_cn = {
        "intuitive": "直觉图景与零门槛精讲",
        "exam_sprint": "高考提分与压轴套路速讲",
        "derivation": "严格公式推导与思维建构",
    }.get(style, "深度精讲")
    excerpt_lines = [ln.strip() for ln in ch["content"].splitlines() if ln.strip()][:6]
    excerpt_md = "\n".join(f"- {ln[:160]}" for ln in excerpt_lines)

    if question.strip():
        return (
            f"### 课本实时答疑 · {ch['title']}\n\n"
            f"针对你提出的疑问：**「{question.strip()}」**（结合 **{prov_name}** 考情与本章原文）：\n\n"
            f"1. **回归课本依据**：\n{excerpt_md}\n\n"
            "2. **核心突破思路**：先界定题目给出的物理量/定义域/反应条件，再把条件翻译成课本主干公式，切忌跳过前提直接套二级结论。\n"
            "3. **联动实验建议**：建议切换到当前学科的「动态可视化实验室」拖动参数滑块亲自观察这一规律的变化趋势。\n\n"
            "> 当前由**内置课本精讲引擎**实时输出；在「模型设置」接入自己的 API Key 后即可启用大模型逐段深度讲解任意上传课本。"
        )

    return (
        f"## AI 课本精讲（{style_cn}）· {ch['title']}\n\n"
        f"> 适用考区：**{prov_name}** ｜ 来源：《{tb.title}》\n\n"
        "### 一、本章核心脉络提炼\n"
        f"{excerpt_md}\n\n"
        "### 二、名师听课抓手（3 个必懂问题）\n"
        "1. **概念从哪来**：弄清本章核心定义或定律是如何通过极限/守恒/实验现象归纳出来的，而非死记硬背。\n"
        "2. **公式怎么用**：区分通式与特例条件（如定义域、恒温恒容、光滑无摩擦、理想气体/稀溶液前提）。\n"
        f"3. **{prov_name}高考怎么考**：选择填空重概念辨析与图像读图，解答大题重多过程拆解与规范踩点书写。\n\n"
        "### 三、随堂互动追问\n"
        "你可以在下方直接输入**“这一节某个公式怎么推导？”**、**“举一道高考真题例子”**或**“这一节最容易错在哪里？”**，我将结合本章原文继续为你实时精讲！"
    )


@router.get("", summary="获取可用课本列表（内置三科全本课本 + 用户导入课本）")
def list_textbooks(
    subject: Optional[str] = Query(default=None),
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    stmt = select(Textbook).order_by(Textbook.is_public.desc(), Textbook.created_at.desc())
    if subject:
        stmt = stmt.where(Textbook.subject == subject.strip().lower())
    rows = session.exec(stmt).all()
    visible = [tb for tb in rows if tb.is_public or tb.owner_id == user.id]
    return [_to_summary(tb) for tb in visible]


@router.post("/upload", status_code=status.HTTP_201_CREATED, summary="导入整本课本文件（PDF/DOCX/TXT/MD），自动解析目录章节")
async def upload_textbook(
    file: UploadFile = File(...),
    title: str = Form(..., min_length=2, max_length=200),
    subject: str = Form(default="math"),
    province_code: str = Form(default="ALL"),
    grade_hint: str = Form(default="高一至高三", max_length=32),
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    sub = subject.strip().lower()
    if sub not in VALID_SUBJECTS:
        raise HTTPException(status_code=400, detail="学科仅支持数学、物理或化学")
    prov = province_code.strip().upper() or "ALL"
    if not session.get(ProvinceProfile, prov):
        prov = "ALL"

    cfg = get_effective_llm_config(session, user.id)
    rel_path, orig_name, extracted = await save_and_extract_upload(file, cfg=cfg)
    chapters = parse_textbook_chapters(extracted)
    tb = Textbook(
        owner_id=user.id,
        is_public=(user.role == "teacher"),
        title=title.strip(),
        subject=sub,
        province_code=prov,
        grade_hint=grade_hint.strip() or "高一至高三",
        source_origin="用户导入整本课本（文件）",
        original_filename=orig_name,
        file_path=rel_path,
        raw_text=extracted,
        chapters_json=json.dumps(chapters, ensure_ascii=False),
    )
    session.add(tb)
    session.commit()
    session.refresh(tb)
    return _to_detail(tb)


@router.post("/import-text", status_code=status.HTTP_201_CREATED, summary="粘贴导入整本课本或长篇教材文本并自动分章")
def import_textbook_text(
    body: TextbookImportTextRequest,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    prov = body.province_code.strip().upper() or "ALL"
    if not session.get(ProvinceProfile, prov):
        prov = "ALL"
    chapters = parse_textbook_chapters(body.content_text)
    tb = Textbook(
        owner_id=user.id,
        is_public=(user.role == "teacher"),
        title=body.title.strip(),
        subject=body.subject,
        province_code=prov,
        grade_hint=body.grade_hint,
        source_origin="用户导入整本课本（文本）",
        raw_text=body.content_text.strip(),
        chapters_json=json.dumps(chapters, ensure_ascii=False),
    )
    session.add(tb)
    session.commit()
    session.refresh(tb)
    return _to_detail(tb)


@router.get("/{textbook_id}", summary="获取整本课本章节目录与全书分析结果")
def get_textbook_detail(
    textbook_id: int,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    tb = session.get(Textbook, textbook_id)
    if not tb or (not tb.is_public and tb.owner_id != user.id):
        raise HTTPException(status_code=404, detail="课本不存在或无权查看")
    return _to_detail(tb)


@router.delete("/{textbook_id}", summary="删除自己导入的课本")
def delete_textbook(
    textbook_id: int,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    tb = session.get(Textbook, textbook_id)
    if not tb or tb.owner_id != user.id:
        raise HTTPException(status_code=404, detail="仅可删除自己导入的课本")
    file_rel = tb.file_path
    for m in session.exec(select(TextbookLectureMessage).where(TextbookLectureMessage.textbook_id == textbook_id)).all():
        session.delete(m)
    session.flush()
    session.delete(tb)
    session.commit()
    if file_rel:
        still_used = session.exec(select(Textbook.id).where(Textbook.file_path == file_rel).limit(1)).first()
        if not still_used:
            target = _resolve_owned_upload_path(file_rel)
            if target and target.is_file():
                target.unlink(missing_ok=True)
    return {"deleted": True, "id": textbook_id}


@router.post("/{textbook_id}/analyze", summary="对整本课本进行 AI 深度结构分析（知识脉络、公式索引、章节权重与备考路线）")
def analyze_whole_textbook(
    textbook_id: int,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    tb = session.get(Textbook, textbook_id)
    if not tb or (not tb.is_public and tb.owner_id != user.id):
        raise HTTPException(status_code=404, detail="课本不存在或无权分析")
    chapters = _safe_json(tb.chapters_json, [])
    prov = session.get(ProvinceProfile, user.province_code)
    prov_name = prov.name if prov else user.province_code
    cfg = get_effective_llm_config(session, user.id)

    local_analysis = _build_local_book_analysis(tb, chapters, prov_name)

    if cfg.source != "unconfigured":
        toc = "\n".join(f"- 第{c['index']+1}章 {c['title']}: {c.get('summary','')[:90]}" for c in chapters[:20])
        sys_p = (
            "你是资深中国高中数理化教研专家。请对整本教材做深度教学分析，严格返回 JSON："
            '{"overview":"整书定位与主干脉络","difficulty_profile":"难度构成","core_formulas":["$公式1$","$公式2$"],'
            '"study_roadmap":["阶段1","阶段2","阶段3"],"chapter_weights":[{"chapter_index":0,"title":"...","weight":"核心压轴|重点主干","estimated_minutes":30,"focus":"核心要点"}],'
            '"exam_strategy":"分省高考备考策略"}。JSON内反斜杠必须双写。'
        )
        usr_p = f"教材：《{tb.title}》，目标考区：{prov_name}\n目录与摘要：\n{toc}\n正文节选：\n{(tb.raw_text or '')[:6000]}"
        try:
            if cfg.provider == "chatgpt_oauth":
                raw = run_chatgpt_oauth_responses(
                    user_id=user.id,
                    model_name=cfg.model_name,
                    system_prompt=sys_p,
                    messages=[{"role": "user", "content": usr_p}],
                    reasoning_effort=cfg.reasoning_effort,
                )
            elif cfg.provider == "codex_cli":
                raw = run_codex_cli_chat(cfg.model_name, sys_p, [{"role": "user", "content": usr_p}])
            else:
                client = create_openai_client(cfg)
                resp = create_chat_completion_compat(
                    client,
                    {
                        "model": cfg.model_name,
                        "messages": [{"role": "system", "content": sys_p}, {"role": "user", "content": usr_p}],
                        "temperature": 0.2,
                    },
                )
                raw = (resp.choices[0].message.content or "").strip() if resp.choices else ""
            parsed = extract_and_parse_json(raw)
            if isinstance(parsed, dict) and isinstance(parsed.get("overview"), str) and parsed["overview"].strip():
                has_extra = any(
                    (
                        isinstance(parsed.get(k), str) and parsed[k].strip()
                        for k in ("difficulty_profile", "exam_strategy")
                    )
                ) or any(
                    (
                        isinstance(parsed.get(k), list) and len(parsed[k]) > 0
                        for k in ("core_formulas", "study_roadmap", "chapter_weights")
                    )
                )
                if has_extra:
                    merged = dict(local_analysis)
                    merged["overview"] = parsed["overview"].strip()
                    if isinstance(parsed.get("difficulty_profile"), str) and parsed["difficulty_profile"].strip():
                        merged["difficulty_profile"] = parsed["difficulty_profile"].strip()
                    if isinstance(parsed.get("exam_strategy"), str) and parsed["exam_strategy"].strip():
                        merged["exam_strategy"] = parsed["exam_strategy"].strip()
                    if isinstance(parsed.get("core_formulas"), list):
                        formulas = [str(f).strip() for f in parsed["core_formulas"] if str(f).strip()]
                        if formulas:
                            merged["core_formulas"] = formulas
                    if isinstance(parsed.get("study_roadmap"), list):
                        roadmap = [str(r).strip() for r in parsed["study_roadmap"] if str(r).strip()]
                        if roadmap:
                            merged["study_roadmap"] = roadmap
                    if isinstance(parsed.get("chapter_weights"), list):
                        weights = [w for w in parsed["chapter_weights"] if isinstance(w, dict) and w.get("title")]
                        if weights:
                            merged["chapter_weights"] = weights
                    merged["mode"] = cfg.provider if cfg.provider in {"chatgpt_oauth", "codex_cli"} else "live_llm"
                    if tb.owner_id == user.id:
                        tb.analysis_json = json.dumps(merged, ensure_ascii=False)
                        session.add(tb)
                        session.commit()
                    return merged
        except Exception:
            pass  # Gracefully fall back to structured analyzer if model returns malformed or incomplete JSON

    if tb.owner_id == user.id:
        tb.analysis_json = json.dumps(local_analysis, ensure_ascii=False)
        session.add(tb)
        session.commit()
    return local_analysis


@router.get("/{textbook_id}/lectures", response_model=list[TextbookLectureMessageOut], summary="获取用户在课本指定章节下的实时 AI 讲解与问答历史")
def get_chapter_lectures(
    textbook_id: int,
    chapter_index: int = Query(default=0, ge=0),
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    rows = session.exec(
        select(TextbookLectureMessage)
        .where(
            TextbookLectureMessage.textbook_id == textbook_id,
            TextbookLectureMessage.chapter_index == chapter_index,
            TextbookLectureMessage.user_id == user.id,
        )
        .order_by(TextbookLectureMessage.created_at.asc(), TextbookLectureMessage.id.asc())
    ).all()
    return [
        TextbookLectureMessageOut(
            id=r.id,  # type: ignore[arg-type]
            textbook_id=r.textbook_id,
            chapter_index=r.chapter_index,
            role=r.role,
            content=r.content,
            mode=r.mode,
            created_at=r.created_at,
        )
        for r in rows[-30:]
    ]


@router.delete("/{textbook_id}/lectures", summary="清空当前用户在课本指定章节的 AI 讲解对话（开启新对话）")
def clear_chapter_lectures(
    textbook_id: int,
    chapter_index: int = Query(default=0, ge=0),
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    rows = session.exec(
        select(TextbookLectureMessage).where(
            TextbookLectureMessage.textbook_id == textbook_id,
            TextbookLectureMessage.chapter_index == chapter_index,
            TextbookLectureMessage.user_id == user.id,
        )
    ).all()
    count = len(rows)
    for r in rows:
        session.delete(r)
    session.commit()
    return {"deleted": count, "textbook_id": textbook_id, "chapter_index": chapter_index}


@router.post("/{textbook_id}/import-lecture", response_model=TextbookLectureMessageOut, summary="将 ChatGPT 网页订阅中的精讲内容一键回流存档到当前章节课堂")
def import_chatgpt_lecture(
    textbook_id: int,
    body: TextbookImportLectureRequest,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    tb = session.get(Textbook, textbook_id)
    if not tb or (not tb.is_public and tb.owner_id != user.id):
        raise HTTPException(status_code=404, detail="课本不存在或无权操作")
    chapters = _safe_json(tb.chapters_json, [])
    if body.chapter_index >= len(chapters):
        raise HTTPException(status_code=400, detail="指定的章节索引超出范围")

    ch = chapters[body.chapter_index]
    q_text = body.question.strip() or f"【{body.source_label}】请为我精讲《{ch['title']}》"
    session.add(
        TextbookLectureMessage(
            textbook_id=textbook_id,
            chapter_index=body.chapter_index,
            user_id=user.id,
            role="user",
            content=q_text,
            mode="chatgpt_web",
        )
    )
    ai_row = TextbookLectureMessage(
        textbook_id=textbook_id,
        chapter_index=body.chapter_index,
        user_id=user.id,
        role="assistant",
        content=body.answer_md.strip(),
        mode="chatgpt_web",
    )
    session.add(ai_row)
    session.commit()
    session.refresh(ai_row)
    return TextbookLectureMessageOut(
        id=ai_row.id,  # type: ignore[arg-type]
        textbook_id=ai_row.textbook_id,
        chapter_index=ai_row.chapter_index,
        role=ai_row.role,
        content=ai_row.content,
        mode=ai_row.mode,
        created_at=ai_row.created_at,
    )


@router.post("/{textbook_id}/explain", response_model=TextbookLectureMessageOut, summary="针对课本指定章节发起 AI 实时精讲或追问（JSON 响应）")
def explain_textbook_chapter(
    textbook_id: int,
    body: TextbookExplainRequest,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    tb = session.get(Textbook, textbook_id)
    if not tb or (not tb.is_public and tb.owner_id != user.id):
        raise HTTPException(status_code=404, detail="课本不存在或无权查看")
    chapters = _safe_json(tb.chapters_json, [])
    if body.chapter_index >= len(chapters):
        raise HTTPException(status_code=400, detail="指定的章节索引超出范围")

    ch = chapters[body.chapter_index]
    prov = session.get(ProvinceProfile, user.province_code)
    prov_name = prov.name if prov else user.province_code
    cfg = get_effective_llm_config(session, user.id)

    user_prompt = body.question.strip() or f"请用「{body.style}」风格为我系统精讲本章《{ch['title']}》的核心概念、推导与高考考法。"
    mode = "demo_engine"
    if cfg.source != "unconfigured":
        sys_p = (
            f"你是「知序学堂」高中数理化实时课本精讲名师（熟悉{prov_name}高考考情）。"
            f"当前课本：《{tb.title}》，当前章节：《{ch['title']}》。"
            "请紧扣以下课本原文进行清晰、深入、循序渐进的讲解，所有公式严格使用 $...$ 或 $$...$$ LaTeX：\n\n"
            f"{ch['content'][:6000]}"
        )
        prior = session.exec(
            select(TextbookLectureMessage)
            .where(
                TextbookLectureMessage.textbook_id == textbook_id,
                TextbookLectureMessage.chapter_index == body.chapter_index,
                TextbookLectureMessage.user_id == user.id,
            )
            .order_by(TextbookLectureMessage.created_at.asc())
        ).all()
        hist = [{"role": m.role, "content": m.content} for m in prior[-6:]]
        hist.append({"role": "user", "content": user_prompt})
        try:
            reply_text = chat_tutor_with_llm(cfg, sys_p, hist)
            mode = cfg.provider if cfg.provider in {"chatgpt_oauth", "codex_cli"} else "live_llm"
        except Exception as exc:
            raise HTTPException(
                status_code=502,
                detail=format_user_llm_error(exc, "AI 课本讲解调用失败，请稍后重试或切换其他模型"),
            ) from exc
    else:
        reply_text = _build_demo_lecture(tb, ch, prov_name, body.style, body.question)

    session.add(
        TextbookLectureMessage(
            textbook_id=textbook_id,
            chapter_index=body.chapter_index,
            user_id=user.id,
            role="user",
            content=user_prompt,
            mode=mode,
        )
    )
    ai_row = TextbookLectureMessage(
        textbook_id=textbook_id,
        chapter_index=body.chapter_index,
        user_id=user.id,
        role="assistant",
        content=reply_text,
        mode=mode,
    )
    session.add(ai_row)
    session.commit()
    session.refresh(ai_row)
    return TextbookLectureMessageOut(
        id=ai_row.id,  # type: ignore[arg-type]
        textbook_id=ai_row.textbook_id,
        chapter_index=ai_row.chapter_index,
        role=ai_row.role,
        content=ai_row.content,
        mode=ai_row.mode,
        created_at=ai_row.created_at,
    )


@router.post("/{textbook_id}/explain-stream", summary="实时流式 SSE AI 课本精讲（支持真实大模型流式输出与演示流式输出）")
def explain_textbook_chapter_stream(
    textbook_id: int,
    body: TextbookExplainRequest,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    tb = session.get(Textbook, textbook_id)
    if not tb or (not tb.is_public and tb.owner_id != user.id):
        raise HTTPException(status_code=404, detail="课本不存在或无权查看")
    chapters = _safe_json(tb.chapters_json, [])
    if body.chapter_index >= len(chapters):
        raise HTTPException(status_code=400, detail="指定的章节索引超出范围")

    ch = chapters[body.chapter_index]
    prov = session.get(ProvinceProfile, user.province_code)
    prov_name = prov.name if prov else user.province_code
    cfg = get_effective_llm_config(session, user.id)
    user_prompt = body.question.strip() or f"请用「{body.style}」风格为我系统精讲本章《{ch['title']}》的核心概念、公式推导与高考高频考法。"
    prior_rows = session.exec(
        select(TextbookLectureMessage)
        .where(
            TextbookLectureMessage.textbook_id == textbook_id,
            TextbookLectureMessage.chapter_index == body.chapter_index,
            TextbookLectureMessage.user_id == user.id,
        )
        .order_by(TextbookLectureMessage.created_at.asc(), TextbookLectureMessage.id.asc())
    ).all()
    prior_hist = [{"role": m.role, "content": m.content} for m in prior_rows[-6:]]
    prior_hist.append({"role": "user", "content": user_prompt})

    def _event_stream():
        collected: list[str] = []
        mode = "demo_engine"
        if cfg.source != "unconfigured":
            sys_p = (
                f"你是 Orrery 高中数理化实时课本精讲名师（熟悉{prov_name}高考考情）。"
                f"当前课本：《{tb.title}》，当前章节：《{ch['title']}》。"
                "请紧扣课本原文进行清晰、深入、循序渐进的互动讲解，所有数理化公式严格使用 $...$ 或 $$...$$：\n\n"
                f"{ch['content'][:6000]}"
            )
            try:
                if cfg.provider == "chatgpt_oauth":
                    mode = "chatgpt_oauth"
                    for delta in stream_chatgpt_oauth_responses(
                        user_id=user.id,
                        model_name=cfg.model_name,
                        system_prompt=sys_p,
                        messages=prior_hist,
                        reasoning_effort=cfg.reasoning_effort,
                    ):
                        if delta:
                            collected.append(delta)
                            yield f"data: {json.dumps({'delta': delta, 'mode': mode}, ensure_ascii=False)}\n\n"
                elif cfg.provider == "codex_cli":
                    mode = "codex_cli"
                    for delta in stream_codex_cli_chat(
                        cfg.model_name,
                        sys_p,
                        prior_hist,
                        reasoning_effort=cfg.reasoning_effort,
                    ):
                        if delta:
                            collected.append(delta)
                            yield f"data: {json.dumps({'delta': delta, 'mode': mode}, ensure_ascii=False)}\n\n"
                else:
                    client = create_openai_client(cfg)
                    stream = create_chat_completion_compat(
                        client,
                        {
                            "model": cfg.model_name,
                            "messages": [{"role": "system", "content": sys_p}, *prior_hist],
                            "temperature": cfg.temperature,
                            "stream": True,
                        },
                    )
                    mode = "live_llm"
                    for chunk in stream:
                        delta = chunk.choices[0].delta.content if chunk.choices and chunk.choices[0].delta else None
                        if delta:
                            collected.append(delta)
                            yield f"data: {json.dumps({'delta': delta, 'mode': mode}, ensure_ascii=False)}\n\n"
            except Exception as exc:
                safe_msg = format_user_llm_error(exc, "实时流式讲解失败，请稍后重试或切换其他模型")
                yield f"data: {json.dumps({'error': safe_msg}, ensure_ascii=False)}\n\n"
                return
        else:
            full = _build_demo_lecture(tb, ch, prov_name, body.style, body.question)
            step = 18
            for i in range(0, len(full), step):
                part = full[i : i + step]
                collected.append(part)
                yield f"data: {json.dumps({'delta': part, 'mode': mode}, ensure_ascii=False)}\n\n"

        final_text = "".join(collected).strip()
        if not final_text:
            yield f"data: {json.dumps({'error': '模型未返回有效讲义内容，请重试或切换其他模型。'}, ensure_ascii=False)}\n\n"
            return
        session.add(
            TextbookLectureMessage(
                textbook_id=textbook_id,
                chapter_index=body.chapter_index,
                user_id=user.id,
                role="user",
                content=user_prompt,
                mode=mode,
            )
        )
        ai_row = TextbookLectureMessage(
            textbook_id=textbook_id,
            chapter_index=body.chapter_index,
            user_id=user.id,
            role="assistant",
            content=final_text,
            mode=mode,
        )
        session.add(ai_row)
        session.commit()
        session.refresh(ai_row)
        yield f"data: {json.dumps({'done': True, 'mode': mode, 'message_id': ai_row.id}, ensure_ascii=False)}\n\n"

    return StreamingResponse(_event_stream(), media_type="text/event-stream")
