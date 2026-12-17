from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlmodel import Session, select

from app.database import get_session
from app.deps import get_current_user
from app.llm.providers import format_user_llm_error, get_effective_llm_config
from app.llm.service import generate_markdown_with_llm
from app.models import CurriculumChapter, StudyNote, User, utc_now
from app.schemas import (
    NoteAIAssistRequest,
    NoteAIAssistResponse,
    StudyNoteCreate,
    StudyNoteOut,
    StudyNoteUpdate,
)

router = APIRouter(prefix="/api/notes", tags=["Study Notes (Notion Workspace)"])


def _split_tags(raw: str) -> list[str]:
    return [t.strip() for t in (raw or "").replace("，", ",").split(",") if t.strip()]


def _join_tags(tags: list[str]) -> str:
    seen: list[str] = []
    for t in tags:
        s = t.strip()
        if s and s not in seen:
            seen.append(s)
    return ",".join(seen)


def _to_out(n: StudyNote) -> StudyNoteOut:
    return StudyNoteOut(
        id=n.id,  # type: ignore[arg-type]
        user_id=n.user_id,
        title=n.title,
        subject=n.subject,
        chapter_id=n.chapter_id,
        content_md=n.content_md,
        tags=_split_tags(n.tags),
        pinned=n.pinned,
        created_at=n.created_at,
        updated_at=n.updated_at,
    )


@router.get("", response_model=list[StudyNoteOut], summary="获取当前用户的个人学习笔记列表（严格隔离）")
def list_notes(
    subject: Optional[str] = Query(default=None),
    chapter_id: Optional[int] = Query(default=None),
    q: Optional[str] = Query(default=None),
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    stmt = (
        select(StudyNote)
        .where(StudyNote.user_id == user.id)
        .order_by(StudyNote.pinned.desc(), StudyNote.updated_at.desc(), StudyNote.id.desc())
    )
    if subject:
        stmt = stmt.where(StudyNote.subject == subject.strip().lower())
    if chapter_id is not None:
        stmt = stmt.where(StudyNote.chapter_id == chapter_id)
    rows = session.exec(stmt).all()
    if q and q.strip():
        kw = q.strip().lower()
        rows = [
            r
            for r in rows
            if kw in r.title.lower() or kw in r.content_md.lower() or kw in (r.tags or "").lower()
        ]
    return [_to_out(r) for r in rows]


@router.post("", response_model=StudyNoteOut, status_code=status.HTTP_201_CREATED, summary="新建个人学习笔记")
def create_note(
    body: StudyNoteCreate,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    if body.chapter_id is not None and not session.get(CurriculumChapter, body.chapter_id):
        raise HTTPException(status_code=400, detail="关联的教材章节不存在")
    now = utc_now()
    note = StudyNote(
        user_id=user.id,
        title=body.title.strip(),
        subject=body.subject,
        chapter_id=body.chapter_id,
        content_md=body.content_md,
        tags=_join_tags(body.tags),
        pinned=body.pinned,
        created_at=now,
        updated_at=now,
    )
    session.add(note)
    session.commit()
    session.refresh(note)
    return _to_out(note)


@router.put("/{note_id}", response_model=StudyNoteOut, summary="更新个人学习笔记")
def update_note(
    note_id: int,
    body: StudyNoteUpdate,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    note = session.get(StudyNote, note_id)
    if not note or note.user_id != user.id:
        raise HTTPException(status_code=404, detail="笔记不存在或无权修改")
    if body.title is not None:
        note.title = body.title.strip()
    if body.subject is not None:
        note.subject = body.subject
    if "chapter_id" in body.model_fields_set:
        if body.chapter_id is None:
            note.chapter_id = None
        else:
            if not session.get(CurriculumChapter, body.chapter_id):
                raise HTTPException(status_code=400, detail="关联的教材章节不存在")
            note.chapter_id = body.chapter_id
    if body.content_md is not None:
        note.content_md = body.content_md
    if body.tags is not None:
        note.tags = _join_tags(body.tags)
    if body.pinned is not None:
        note.pinned = body.pinned
    note.updated_at = utc_now()
    session.add(note)
    session.commit()
    session.refresh(note)
    return _to_out(note)


@router.delete("/{note_id}", summary="删除个人学习笔记")
def delete_note(
    note_id: int,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    note = session.get(StudyNote, note_id)
    if not note or note.user_id != user.id:
        raise HTTPException(status_code=404, detail="笔记不存在或无权删除")
    session.delete(note)
    session.commit()
    return {"deleted": True, "id": note_id}


@router.post("/ai-assist", response_model=NoteAIAssistResponse, summary="AI 笔记辅助（提炼要点 / 补全公式表 / 生成自测闪卡）")
def ai_assist_note(
    body: NoteAIAssistRequest,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    cfg = get_effective_llm_config(session, user.id)
    sub_cn = {"math": "高中数学", "physics": "高中物理", "chemistry": "高中化学"}.get(body.subject, "高中数理化")
    action_map = {
        "summarize": "将以下笔记提炼为结构清晰的高考考前 3 分钟速记清单（保留关键 LaTeX 公式）。",
        "expand_formulas": "补充与以下笔记密切相关的高考高频公式、二级结论与典型易错提醒（使用 Markdown 表格与 $...$ LaTeX）。",
        "make_flashcards": "根据以下笔记生成 3 组「问题 + 答案解析」形式的考前自测闪卡（支持 LaTeX 公式）。",
    }

    if cfg.source != "unconfigured":
        try:
            sys_p = f"你是资深{sub_cn}名师，擅长编写清晰、精准、带 LaTeX 公式的 Markdown 学习笔记。"
            usr_p = f"任务：{action_map[body.action]}\n\n笔记标题：{body.title or '未命名'}\n笔记正文：\n{body.content_md}"
            result = generate_markdown_with_llm(cfg, sys_p, usr_p)
            return NoteAIAssistResponse(
                result_md=result,
                mode=cfg.provider if cfg.provider in {"chatgpt_oauth", "codex_cli"} else "live_llm",
            )
        except Exception as exc:
            raise HTTPException(
                status_code=502,
                detail=format_user_llm_error(exc, "AI 笔记助手调用失败，请稍后重试或切换其他模型"),
            ) from exc

    # Built-in Demo Engine fallback when user has not configured BYOK API key yet
    lines = [ln.strip(" -#•") for ln in body.content_md.splitlines() if ln.strip()][:5]
    bullet_preview = "\n".join(f"- {ln[:120]}" for ln in lines) or "- 请补充笔记核心内容后再次提炼"
    title_str = body.title.strip() or f"{sub_cn}专题笔记"

    if body.action == "summarize":
        demo_md = (
            f"## AI 考前速记摘要 · {title_str}\n\n"
            f"### 核心要点梳理\n{bullet_preview}\n\n"
            "### 考场核对清单\n"
            "- **条件先审**：定义域、单位制、状态标注（气体/溶液/标况）优先圈出。\n"
            "- **通法优先**：先列主干公式再代入数值，避免跳步引起符号错误。\n\n"
            "> 当前为**智能演示引擎**生成；在左侧「模型设置」接入 DeepSeek / GPT / Gemini / 通义千问 API 后即可获得针对正文逐句深度改写。"
        )
    elif body.action == "expand_formulas":
        formula_table = {
            "math": "| 常见公式 | 表达式 | 适用情境 |\n| --- | --- | --- |\n| 切线放缩 | $e^x \\ge x+1$，$\\ln x \\le x-1$ | 导数恒成立与比较大小 |\n| 基本不等式 | $a+b \\ge 2\\sqrt{ab}\\ (a,b>0)$ | 积定和最小、和定积最大 |\n| 椭圆焦点三角形 | $S = b^2\\tan\\frac{\\theta}{2}$ | 圆锥曲线面积速算 |",
            "physics": "| 常见公式 | 表达式 | 适用情境 |\n| --- | --- | --- |\n| 动能定理 | $W_{\\text{合}}=\\frac{1}{2}mv_2^2-\\frac{1}{2}mv_1^2$ | 变力与多过程问题 |\n| 洛伦兹力圆周 | $R=\\frac{mv}{qB},\\ T=\\frac{2\\pi m}{qB}$ | 带电粒子磁场轨迹 |\n| 感应电荷量 | $q = n\\frac{\\Delta\\Phi}{R_{\\text{总}}}$ | 电磁感应双杆与动量综合 |",
            "chemistry": "| 常见公式 | 表达式 | 适用情境 |\n| --- | --- | --- |\n| 键能算焓变 | $\\Delta H = E_{\\text{断}} - E_{\\text{成}}$ | 反应热计算 |\n| 晶胞密度 | $\\rho=\\frac{ZM}{N_A a^3\\times 10^{-30}}\\,\\text{g/cm}^3$ | 选必二晶体定量计算 |\n| 半中和点 | $c(\\text{HA})=c(\\text{A}^-) \\Rightarrow \\text{pH}=\\text{p}K_a$ | 酸碱滴定曲线读图 |",
        }[body.subject]
        demo_md = f"## 高考高频公式与二级结论补充（{sub_cn}）\n\n{formula_table}\n\n> 演示引擎输出 · 接入模型设置 API Key 后将按当前笔记段落精准定制拓展。"
    else:
        demo_md = (
            f"## 考前自测闪卡 · {title_str}\n\n"
            "- **Q1**：本节核心定理/公式的使用前提条件是什么？最常漏掉哪一个边界约束？\n"
            "  - **参考自检**：核对定义域、取等条件、守恒前提或标况状态。\n"
            "- **Q2**：如果把题干中的已知量改为含参变量，分类讨论的分界点如何确定？\n"
            "  - **参考自检**：从临界零点、极值点或方向反转点切入分类。\n"
            "- **Q3**：能否不看笔记默写出本节 2 个主干公式并举出一道典型错题？\n\n"
            "> 演示引擎输出 · 接入个人 API Key 可基于你的笔记实时生成专属问答闪卡。"
        )
    return NoteAIAssistResponse(result_md=demo_md, mode="demo_engine")
