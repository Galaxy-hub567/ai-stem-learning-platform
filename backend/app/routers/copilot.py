import json
from fastapi import APIRouter, Depends, HTTPException
from sqlmodel import Session, select

from app.database import get_session
from app.deps import get_current_user
from app.llm.providers import get_effective_llm_config
from app.llm.service import chat_tutor_with_llm, solve_image_with_llm
from app.models import CopilotMessage, CurriculumChapter, ProvinceProfile, User, WrongQuestion
from app.schemas import (
    CopilotChatRequest,
    CopilotMessageOut,
    SolveImageRequest,
    SolveImageResponse,
)

router = APIRouter(prefix="/api/copilot", tags=["Global AI Copilot & Snap-Solve"])


def _to_out(m: CopilotMessage) -> CopilotMessageOut:
    return CopilotMessageOut(
        id=m.id,  # type: ignore[arg-type]
        role=m.role,
        content=m.content,
        page_context=m.page_context,
        mode=m.mode,
        created_at=m.created_at,
    )


def _demo_copilot_reply(
    *,
    message: str,
    user: User,
    prov: ProvinceProfile | None,
    unmastered_wrongs: int,
    chapters: list[CurriculumChapter],
) -> str:
    prov_name = prov.name if prov else user.province_code
    exam_region = prov.exam_region if prov else "全国通用"
    text = message.strip()

    if any(k in text for k in ("计划", "规划", "提分", "怎么学", "复习")):
        return (
            f"### {prov_name}（{exam_region}）· {user.grade}专属提分路线\n\n"
            f"1. **优先止损（5 分钟）**：你当前错题本中有 **{unmastered_wrongs}** 道待巩固错题，建议先在「错题本」勾选薄弱题一键生成变式巩固卷。\n"
            f"2. **锁定本省压轴方向（15 分钟）**：{prov_name}在数学侧重 `{(prov.math_style if prov else '函数导数与圆锥曲线')[:42]}…`；建议先精读「笔记与讲义」对应章节公式表。\n"
            "3. **自适应难度冲刺（10 分钟）**：前往「自适应刷题」从 Level 2 起步，连续答对自动跃迁至 Level 3 压轴难度。\n\n"
            "> 当前由**内置智能演示引擎**响应；点击左侧「模型设置」接入 DeepSeek / 通义千问 / GPT / Gemini / Ollama 后即可启用实时大模型深度推理。"
        )
    if any(k in text for k in ("导数", "单调", "极值", "放缩")):
        return (
            "### 高中数学 · 导数压轴核心拆解\n\n"
            "处理含参函数 $f(x)$ 单调性与极值问题的标准四步：\n"
            "1. **先写定义域**（含 $\\ln x$ 必标 $x>0$）；\n"
            "2. **求导并通分因式分解**，重点观察分子一次/二次函数的根分布；\n"
            "3. **按临界参数值画表格**：列出 $f'(x)$ 符号与 $f(x)$ 增减箭头；\n"
            "4. **常用切线放缩**：$e^x \\ge x+1$，$\\ln x \\le x-1$，$e^x \\ge ex$。\n\n"
            "可直接前往「笔记与讲义 → 第 9 章 导数」阅读完整母题，或进入对应专题卷实战演练。"
        )
    if any(k in text for k in ("圆锥曲线", "椭圆", "双曲线", "抛物线", "焦点三角形")):
        return (
            "### 圆锥曲线焦点三角形核心推导\n\n"
            "设椭圆 $\\frac{x^2}{a^2}+\\frac{y^2}{b^2}=1$（$a>b>0$），$P$ 为椭圆上一点，$\\angle F_1PF_2=\\theta$：\n"
            "- 由定义：$|PF_1|+|PF_2|=2a$；\n"
            "- 由余弦定理：$4c^2 = |PF_1|^2+|PF_2|^2 - 2|PF_1||PF_2|\\cos\\theta = 4a^2 - 2|PF_1||PF_2|(1+\\cos\\theta)$；\n"
            "- 解得 $|PF_1||PF_2| = \\frac{2b^2}{1+\\cos\\theta}$，代入面积公式即得：\n"
            "$$S_{\\triangle PF_1F_2} = \\frac{1}{2}|PF_1||PF_2|\\sin\\theta = b^2\\tan\\frac{\\theta}{2}$$\n\n"
            "双曲线对应结论为 $S = \\frac{b^2}{\\tan(\\theta/2)}$。建议到「知识图谱」点选第 7 章联动刷题！"
        )
    if any(k in text for k in ("物理", "电磁", "磁场", "板块", "动量", "牛顿")):
        return (
            "### 高中物理综合大题破题模型\n\n"
            "- **力学多过程**：能用**动能定理** $W_{\\text{合}}=\\Delta E_k$ 或**动量守恒** $m_1v_1+m_2v_2=m_1v_1'+m_2v_2'$ 时优先列守恒式，避免繁琐分段加速度。\n"
            "- **带电粒子磁场轨迹**：先找圆心、画弦垂线，套用 $R=\\frac{mv}{qB}$ 与 $T=\\frac{2\\pi m}{qB}$。\n"
            "- **电磁感应双杆模型**：求电荷量必用 $q=n\\frac{\\Delta\\Phi}{R_{\\text{总}}}$，光滑等距双杆直接联立动量守恒与能量守恒。\n\n"
            f"针对**{prov_name}**物理考情：{prov.physics_style if prov else '注重受力分析与电磁综合模型建构。'}"
        )
    if any(k in text for k in ("化学", "平衡", "电化学", "电池", "有机", "工艺", "滴定")):
        return (
            "### 高中化学高频大题规范得分策略\n\n"
            "- **化学平衡与 $K_p$**：先列三段式求出各组分物质的量分数 $x_i$，再用分压 $p_i = p_{\\text{总}}\\cdot x_i$ 代入 $K_p$ 表达式。\n"
            "- **新型膜电池**：放电时失电子作负极（氧化）、阳离子移向正极；配电极方程务必按介质酸碱性补 $\\text{H}^+$ 或 $\\text{OH}^-$。\n"
            "- **有机同分异构体**：先算不饱和度 $\\Omega = \\frac{2C+2+N-H-X}{2}$，再定碳骨架与官能团位置。\n\n"
            f"针对**{prov_name}**化学考情：{prov.chemistry_style if prov else '强调反应原理、工艺流程与实验探究规范表达。'}"
        )
    if any(k in text for k in ("省", "考情", "高考", "命题", "卷")):
        topics = json.loads(prov.high_freq_topics_json or "{}") if prov else {}
        math_t = "、".join(topics.get("math", [])[:4])
        phys_t = "、".join(topics.get("physics", [])[:4])
        chem_t = "、".join(topics.get("chemistry", [])[:4])
        return (
            f"### {prov_name}（{exam_region}）数理化命题画像\n\n"
            f"- **选科与教材**：{prov.exam_mode if prov else '新高考'} ｜ {prov.textbook_version if prov else '人教版'}\n"
            f"- **数学高频**：{math_t or '导数、圆锥曲线、数列与概率'}\n"
            f"- **物理高频**：{phys_t or '动力学、动量、磁场与电磁感应'}\n"
            f"- **化学高频**：{chem_t or '化学平衡、电化学、水溶液与有机合成'}\n\n"
            "你可以在「全国考情地图」页面点击任意两个省份进行双省横向对比！"
        )

    sample_ch = chapters[0].title if chapters else "函数与导数"
    return (
        f"已收到你的提问：**「{text[:80]}」**\n\n"
        f"结合你的考区（**{prov_name}** · {user.grade}），建议从以下路径快速突破：\n"
        f"1. **查公式与精读讲义**：前往「笔记与讲义工作台」查阅 30 章完整数理化公式手册（例如《{sample_ch}》）。\n"
        "2. **可视化定位薄弱点**：在「交互知识图谱」中点击对应章节节点，直达专题测验。\n"
        "3. **拍照/截图分步解题**：打开「AI 识题与刷题」粘贴题目截图即可获得分步推导。\n\n"
        "> 当前使用**内置演示引擎**回复；在左侧「模型设置」配置 DeepSeek / GPT / Gemini / 通义千问 / Ollama API Key 后即可解锁全自由度深度对话。"
    )


@router.get("/history", response_model=list[CopilotMessageOut], summary="获取当前用户的全局 AI 伴学助教对话记录")
def get_copilot_history(
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    rows = session.exec(
        select(CopilotMessage)
        .where(CopilotMessage.user_id == user.id)
        .order_by(CopilotMessage.created_at.asc(), CopilotMessage.id.asc())
    ).all()
    return [_to_out(r) for r in rows[-40:]]


@router.delete("/history", summary="清空当前用户的全局 AI 伴学助教对话记录")
def clear_copilot_history(
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    rows = session.exec(select(CopilotMessage).where(CopilotMessage.user_id == user.id)).all()
    for r in rows:
        session.delete(r)
    session.commit()
    return {"cleared": len(rows)}


@router.post("/chat", response_model=CopilotMessageOut, summary="与全站常驻 AI 伴学助教对话（支持 BYOK 真实模型与内置演示引擎）")
def chat_copilot(
    body: CopilotChatRequest,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    prov = session.get(ProvinceProfile, user.province_code)
    prov_name = prov.name if prov else user.province_code
    cfg = get_effective_llm_config(session, user.id)

    prior = session.exec(
        select(CopilotMessage)
        .where(CopilotMessage.user_id == user.id)
        .order_by(CopilotMessage.created_at.asc(), CopilotMessage.id.asc())
    ).all()
    history = [{"role": m.role, "content": m.content} for m in prior[-8:]]
    history.append({"role": "user", "content": body.message.strip()})

    mode = "demo_engine"
    if cfg.source != "unconfigured":
        sys_prompt = (
            f"你是「知序学堂」全站 AI 数理化伴学助教。当前用户身份：{user.role}，目标考区：{prov_name}，"
            f"年级：{user.grade}，当前所在页面：{body.page_context or '学习总控台'}。"
            "请用清晰、严谨、鼓舞人心的高中数理化名师风格作答；所有数学/物理/化学公式严格使用 $...$ 或 $$...$$ LaTeX 格式。"
        )
        try:
            reply_text = chat_tutor_with_llm(cfg, sys_prompt, history)
            mode = cfg.provider if cfg.provider in {"chatgpt_oauth", "codex_cli"} else "live_llm"
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"AI 伴学助教调用失败：{exc}") from exc
    else:
        unmastered_wrongs = len(
            session.exec(
                select(WrongQuestion.id).where(
                    WrongQuestion.student_id == user.id,
                    WrongQuestion.mastered == False,  # noqa: E712
                )
            ).all()
        )
        chapters = session.exec(select(CurriculumChapter).limit(5)).all()
        reply_text = _demo_copilot_reply(
            message=body.message,
            user=user,
            prov=prov,
            unmastered_wrongs=unmastered_wrongs,
            chapters=chapters,
        )

    u_msg = CopilotMessage(
        user_id=user.id,
        role="user",
        content=body.message.strip(),
        page_context=body.page_context,
        mode=mode,
    )
    a_msg = CopilotMessage(
        user_id=user.id,
        role="assistant",
        content=reply_text,
        page_context=body.page_context,
        mode=mode,
    )
    session.add(u_msg)
    session.add(a_msg)
    session.commit()
    session.refresh(a_msg)
    return _to_out(a_msg)


@router.post("/solve-image", response_model=SolveImageResponse, summary="拍照/截图/文本多模态识题与分步解析")
def solve_image_problem(
    body: SolveImageRequest,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    if not body.image_data_url and not body.problem_text.strip():
        raise HTTPException(status_code=400, detail="请上传或粘贴题目图片，或输入题目文本内容")
    if body.image_data_url and not body.image_data_url.startswith("data:image/"):
        raise HTTPException(status_code=400, detail="仅支持合法的图片格式（PNG / JPEG / WEBP）")

    prov = session.get(ProvinceProfile, user.province_code)
    prov_name = prov.name if prov else user.province_code
    cfg = get_effective_llm_config(session, user.id)

    # Pick matching chapter for recommendation
    chapters = session.exec(
        select(CurriculumChapter)
        .where(CurriculumChapter.subject == body.subject)
        .order_by(CurriculumChapter.chapter_no)
    ).all()

    if cfg.source != "unconfigured":
        try:
            parsed = solve_image_with_llm(
                cfg,
                subject=body.subject,
                province_name=prov_name,
                image_data_url=body.image_data_url,
                problem_text=body.problem_text,
                hint=body.hint,
            )
            kps = [str(k) for k in parsed.get("knowledge_points", []) if str(k).strip()]
            matched_ch = next(
                (
                    ch
                    for ch in chapters
                    if any(kp.lower() in ch.key_points_json.lower() or kp.lower() in ch.title.lower() for kp in kps)
                ),
                chapters[0] if chapters else None,
            )
            return SolveImageResponse(
                recognized_stem=str(parsed.get("recognized_stem") or body.problem_text or "已识别上传题目图片"),
                steps=[str(s) for s in parsed.get("steps", []) if str(s).strip()] or ["请检查题目清晰度后重试。"],
                final_answer=str(parsed.get("final_answer") or "见上述推导步骤"),
                knowledge_points=kps or ["综合应用"],
                pitfalls=[str(p) for p in parsed.get("pitfalls", []) if str(p).strip()],
                recommended_chapter_id=matched_ch.id if matched_ch else None,
                recommended_chapter_title=matched_ch.title if matched_ch else "",
                mode=cfg.provider if cfg.provider in {"chatgpt_oauth", "codex_cli"} else "live_llm",
            )
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"多模态识题调用失败（请确认所选模型支持视觉或文本输入）：{exc}") from exc

    # Rich subject-specific Smart Demo Engine response when BYOK is not configured yet
    demo_bank = {
        "math": {
            "chapter_no": 9,
            "stem": body.problem_text.strip()
            or "已知函数 $f(x)=e^x - ax - 1$（$a\\in\\mathbb{R}$），讨论 $f(x)$ 在 $\\mathbb{R}$ 上的单调性，并求当 $a>0$ 时的最小值。",
            "steps": [
                "第一步（审定义域与求导）：函数定义域为 $\\mathbb{R}$，求导得 $f'(x) = e^x - a$。",
                "第二步（按参数 $a$ 分类讨论）：① 当 $a \\le 0$ 时，$e^x > 0 \\ge a$ 恒成立，故 $f'(x)>0$，$f(x)$ 在 $\\mathbb{R}$ 上单调递增。",
                "第三步（正参数驻点分析）：② 当 $a > 0$ 时，令 $f'(x)=0$ 得唯一驻点 $x = \\ln a$；在 $(-\\infty, \\ln a)$ 上 $f'(x)<0$ 单调递减，在 $(\\ln a, +\\infty)$ 上 $f'(x)>0$ 单调递增。",
                "第四步（代回求极小值即最小值）：$f(x)_{\\min} = f(\\ln a) = a - a\\ln a - 1$。",
            ],
            "answer": "$a\\le 0$ 时在 $\\mathbb{R}$ 上单调递增；$a>0$ 时在 $(-\\infty,\\ln a)$ 递减、$(\\ln a,+\\infty)$ 递增，最小值为 $a - a\\ln a - 1$。",
            "kps": ["导数", "函数单调性", "含参讨论", "极值与最值"],
            "pitfalls": [
                "切勿漏掉 $a\\le 0$ 情形导致 $\\ln a$ 无意义。",
                "写单调区间时两个区间若不连续不可用“$\\cup$”连接，应用“和”或逗号隔开。",
            ],
        },
        "physics": {
            "chapter_no": 9,
            "stem": body.problem_text.strip()
            or "两根间距为 $L$ 的光滑平行金属导轨水平放置于磁感应强度为 $B$ 的竖直匀强磁场中，质量为 $m$、电阻为 $R$ 的导体棒以初速度 $v_0$ 滑入磁场（导轨左端接阻值为 $R$ 的定值电阻），求导体棒停下前滑行的总位移 $x$ 及定值电阻产生的焦耳热 $Q_R$。",
            "steps": [
                "第一步（建动力学与动量方程）：任意时刻感应电动势 $E=BLv$，回路电流 $I=\\frac{BLv}{2R}$，安培力 $F_{\\text{安}}=BIL=\\frac{B^2L^2v}{2R}$。",
                "第二步（应用动量定理求电荷量与位移）：对全过程列动量定理 $-B\\bar{I}Lt = 0 - mv_0 \\Rightarrow BLq = mv_0$，又 $q=\\frac{\\Delta\\Phi}{R_{\\text{总}}}=\\frac{BLx}{2R}$，联立得 $x = \\frac{2mRv_0}{B^2L^2}$。",
                "第三步（应用能量守恒分配焦耳热）：系统总焦耳热 $Q_{\\text{总}} = \\frac{1}{2}mv_0^2$；因导体棒与定值电阻串联且阻值均为 $R$，热量平分。",
            ],
            "answer": "滑行总位移 $x = \\frac{2mRv_0}{B^2L^2}$，定值电阻产生焦耳热 $Q_R = \\frac{1}{4}mv_0^2$。",
            "kps": ["电磁感应", "单双杆模型", "动量与电磁综合"],
            "pitfalls": [
                "计算感应电荷量 $q$ 时分母必须取回路**总电阻** $R_{\\text{总}}=2R$ 而非单个电阻 $R$。",
                "求单个定值电阻发热时切勿忘记按电阻串联比例分配总焦耳热。",
            ],
        },
        "chemistry": {
            "chapter_no": 5,
            "stem": body.problem_text.strip()
            or "一定温度下，向容积恒为 $2\\,\\text{L}$ 的密闭容器中通入 $2\\,\\text{mol}\\,\\text{SO}_2(g)$ 和 $1\\,\\text{mol}\\,\\text{O}_2(g)$，发生反应 $2\\text{SO}_2(g)+\\text{O}_2(g)\\rightleftharpoons 2\\text{SO}_3(g)\\ \\Delta H<0$，达平衡时测得 $\\text{SO}_2$ 转化率为 $80\\%$，求该温度下浓度平衡常数 $K$。",
            "steps": [
                "第一步（列浓度三段式）：初始浓度 $c(\\text{SO}_2)=1.0\\,\\text{mol/L}$，$c(\\text{O}_2)=0.5\\,\\text{mol/L}$，$c(\\text{SO}_3)=0$。",
                "第二步（算变化浓度）：$\\Delta c(\\text{SO}_2)=1.0\\times 80\\%=0.8\\,\\text{mol/L}$，按计量数比 $\\Delta c(\\text{O}_2)=0.4\\,\\text{mol/L}$，$\\Delta c(\\text{SO}_3)=0.8\\,\\text{mol/L}$。",
                "第三步（算平衡浓度与 $K$）：平衡时 $c(\\text{SO}_2)=0.2$，$c(\\text{O}_2)=0.1$，$c(\\text{SO}_3)=0.8\\,\\text{mol/L}$，代入得 $K=\\frac{0.8^2}{0.2^2\\times 0.1}=160\\,\\text{L/mol}$。",
            ],
            "answer": "该温度下化学平衡常数 $K = 160\\,\\text{L/mol}$。",
            "kps": ["化学平衡", "平衡常数Kp", "化学反应速率"],
            "pitfalls": [
                "三段式必须先除以容器体积 $2\\,\\text{L}$ 换算为**物质的量浓度**，切勿直接代物质的量计算 $K$。",
                "平衡常数表达式中各浓度幂次严格对应方程式化学计量数。",
            ],
        },
    }[body.subject]

    rec_ch = next((c for c in chapters if c.chapter_no == demo_bank["chapter_no"]), chapters[0] if chapters else None)
    return SolveImageResponse(
        recognized_stem=demo_bank["stem"],
        steps=demo_bank["steps"],
        final_answer=demo_bank["answer"],
        knowledge_points=demo_bank["kps"],
        pitfalls=demo_bank["pitfalls"],
        recommended_chapter_id=rec_ch.id if rec_ch else None,
        recommended_chapter_title=rec_ch.title if rec_ch else "",
        mode="demo_engine",
    )
