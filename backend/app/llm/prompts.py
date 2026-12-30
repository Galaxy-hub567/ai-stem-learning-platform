import json
from typing import Optional

from app.models import ProvinceProfile


SUBJECT_NAMES = {
    "math": "高中数学",
    "physics": "高中物理",
    "chemistry": "高中化学",
}

DIFFICULTY_LABELS = {
    1: "基础概念与直接应用（适合夯实基础）",
    2: "高考中档综合题（需要多步推理或方法结合）",
    3: "高考压轴/拔高题（强调分类讨论、临界极值或综合创新）",
}

_MCQ_REFERENCE_RULE = (
    "选项顺序会打乱，只有 answer 字段使用选项字母。题干、选项与解析请直接引用选项内容或计算结果，"
    "不要用选项字母或排列顺序指代选项。"
)


def _province_context(province: Optional[ProvinceProfile], subject: str) -> str:
    if not province:
        return "考区：全国通用标准课标。"
    style_map = {
        "math": province.math_style,
        "physics": province.physics_style,
        "chemistry": province.chemistry_style,
    }
    subject_style = style_map.get(subject, "")
    return (
        f"目标省份/考区：{province.name}（{province.code}）\n"
        f"高考模式：{province.exam_mode}\n"
        f"教材版本：{province.textbook_version}\n"
        f"该省{SUBJECT_NAMES.get(subject, subject)}命题特点：{subject_style}"
    )


def build_quiz_generation_prompts(
    *,
    subject: str,
    material_text: str,
    province: Optional[ProvinceProfile],
    mcq_count: int = 3,
    short_count: int = 1,
    difficulty: int = 2,
    knowledge_focus: str = "",
    prompt_version: str = "v2",
) -> tuple[str, str]:
    """
    Returns (system_prompt, user_prompt).
    Supports prompt_version='v1' (baseline for ablation) and 'v2' (province-aware + strict STEM LaTeX + rubric).
    """
    sub_cn = SUBJECT_NAMES.get(subject, subject)
    clipped = (material_text or "").strip()[:6000]

    schema_example = json.dumps(
        {
            "questions": [
                {
                    "q_type": "mcq",
                    "stem": "题干内容（公式用 $...$ 包裹，如 $f'(x) = 2x$）",
                    "options": ["选项A内容（不要带A.前缀）", "选项B内容", "选项C内容", "选项D内容"],
                    "answer": "B",
                    "rubric": [],
                    "explanation": "分步推导出正确结果，结合各选项的具体内容解释错因",
                    "knowledge_point": "导数与函数单调性",
                    "difficulty": difficulty,
                    "max_score": 5,
                },
                {
                    "q_type": "short",
                    "stem": "解答/计算题题干（明确已知条件与所求物理量/表达式）",
                    "options": [],
                    "answer": "标准参考解答与最终结果",
                    "rubric": [
                        {"step": "列出核心公式或规律方程", "points": 4},
                        {"step": "正确联立推导并代入计算", "points": 4},
                        {"step": "写出最终数值、范围或单位", "points": 2},
                    ],
                    "explanation": "完整标准解析与易错步骤提示",
                    "knowledge_point": "牛顿第二定律",
                    "difficulty": difficulty,
                    "max_score": 10,
                },
            ]
        },
        ensure_ascii=False,
        indent=2,
    )

    if prompt_version == "v1":
        sys_prompt = f"你是一位{sub_cn}老师，请根据提供的学习资料出题，并以 JSON 格式输出。{_MCQ_REFERENCE_RULE}"
        user_prompt = (
            f"请根据以下资料生成 {mcq_count} 道单选题和 {short_count} 道简答/计算题，难度等级为 {difficulty}。\n"
            f"输出 JSON 格式如下：\n{schema_example}\n\n"
            f"学习资料：\n{clipped}"
        )
        return sys_prompt, user_prompt

    # V2: Province-aware, strict STEM correctness & JSON LaTeX escaping instructions
    prov_ctx = _province_context(province, subject)
    focus_line = f"重点考查知识点：{knowledge_focus}\n" if knowledge_focus.strip() else ""

    sys_prompt = (
        f"你是一位资深{sub_cn}高考命题教研专家。\n"
        "请严格遵守以下命题与输出规范：\n"
        "1. 紧扣给定教学资料与目标省份高考命题风格，禁止编造与资料或科学事实冲突的结论。\n"
        "2. 数学/物理/化学公式必须使用标准 LaTeX（行内 `$...$`），在 JSON 字符串中反斜杠必须双写（如 `\\\\frac{1}{2}`、`\\\\Delta`），字符串内引号一律使用中文「」或“”，禁止出现未转义英文双引号 `\"` 与裸换行。\n"
        f"3. 每道单选题必须有且仅有 1 个唯一正确答案，4 个选项互斥且干扰项具有高中常见易错点迷惑性。{_MCQ_REFERENCE_RULE}\n"
        "4. 每道解答/简答题（q_type='short'）必须给出 2~4 条高考阅卷式分步采分点（rubric），各步骤分值之和等于 max_score（默认 10 分）。\n"
        "5. 严禁在题干、选项或解析中出现「题目有误」「请重新检查」「无法确定」「存在争议」「以上都对」「以上都不对」等自我怀疑或元讨论表述；所有数值与推导必须自洽唯一。\n"
        "6. 解析（explanation）应包含清晰推导、必要的【二级结论/一题多解】思路提示及【易错点】，只输出合法且完整闭合的单个 JSON 对象，不要输出任何额外说明文字。"
    )

    user_prompt = (
        f"【考情背景】\n{prov_ctx}\n\n"
        f"【出题要求】\n"
        f"- 学科：{sub_cn}\n"
        f"- 题量：单选题（mcq）{mcq_count} 道，解答/简答题（short）{short_count} 道\n"
        f"- 目标难度：Level {difficulty} — {DIFFICULTY_LABELS.get(difficulty, '')}\n"
        f"{focus_line}"
        f"- 必须严格遵循以下 JSON 结构：\n{schema_example}\n\n"
        f"【参考教学资料】\n{clipped}"
    )
    return sys_prompt, user_prompt


def build_remediation_prompts(
    *,
    subject: str,
    province: Optional[ProvinceProfile],
    wrong_items: list[dict],
    material_excerpt: str = "",
) -> tuple[str, str]:
    sub_cn = SUBJECT_NAMES.get(subject, subject)
    prov_ctx = _province_context(province, subject)

    wrong_desc_lines = []
    for idx, item in enumerate(wrong_items, 1):
        choices = "  ".join(f"{chr(65 + i)}. {text}" for i, text in enumerate(item.get("options") or []))
        options_line = f"   原选项：{choices}\n" if choices else ""
        wrong_desc_lines.append(
            f"{idx}. 知识点：{item['knowledge_point']}（原难度 Level {item['difficulty']}）\n"
            f"   原题干：{item['stem']}\n"
            f"{options_line}"
            f"   标准答案：{item['answer']}；学生曾错答：{item.get('student_answer') or '未记录'}"
        )
    wrong_block = "\n".join(wrong_desc_lines)
    mat_block = f"\n【原教材参考片段】\n{material_excerpt[:2500]}" if material_excerpt.strip() else ""

    sys_prompt = (
        f"你是{sub_cn}个性化错题巩固命题专家。\n"
        "你的任务是针对学生的历史错题，生成“同知识点、更换情景或数值、避免机械背答案”的全新变式巩固单选题。\n"
        f"{_MCQ_REFERENCE_RULE}\n"
        "公式使用 LaTeX（JSON 中反斜杠双写），每题必须有唯一正确答案与针对易错点的详细解析，仅输出单个合法 JSON 对象。"
    )

    user_prompt = (
        f"【考情背景】\n{prov_ctx}\n\n"
        f"【学生错题清单】\n{wrong_block}{mat_block}\n\n"
        f"请为以上每道错题各生成 1 道全新变式单选题（共 {len(wrong_items)} 道），保持相同 knowledge_point 字段，"
        f"返回格式：{{\"questions\": [{{\"q_type\": \"mcq\", \"stem\": \"...\", \"options\": [\"...\",\"...\",\"...\",\"...\"], "
        f"\"answer\": \"A\", \"rubric\": [], \"explanation\": \"...\", \"knowledge_point\": \"...\", \"difficulty\": 2, \"max_score\": 5}}]}}"
    )
    return sys_prompt, user_prompt


def build_short_grading_prompts(
    *,
    subject: str,
    stem: str,
    reference_answer: str,
    rubric: list[dict],
    max_score: float,
    student_answer: str,
) -> tuple[str, str]:
    sub_cn = SUBJECT_NAMES.get(subject, subject)
    rubric_text = json.dumps(rubric, ensure_ascii=False) if rubric else "按核心思路、关键公式与最终结论综合给分"

    sys_prompt = (
        f"你是严谨的{sub_cn}高考阅卷教师，请严格按照采分点（Rubric）对学生作答进行分步评分。\n"
        "只要学生的等价数学/物理/化学推导或同义表述正确，应给予相应步骤分；不得因表述习惯不同而无理扣分。\n"
        "仅输出单个合法 JSON 对象。"
    )

    user_prompt = (
        f"【题目】\n{stem}\n\n"
        f"【标准参考答案】\n{reference_answer}\n\n"
        f"【采分点 Rubric（满分 {max_score} 分）】\n{rubric_text}\n\n"
        f"【学生作答】\n{student_answer or '（未作答）'}\n\n"
        f"请严格按以下 JSON 格式返回评分结果：\n"
        f'{{"total_score": 0, "step_breakdown": [{{"step": "采分点说明", "awarded": 0, "max_points": 4, "comment": "得分或扣分依据"}}], '
        f'"feedback": "总体评价与下一步改进建议"}}'
    )
    return sys_prompt, user_prompt


def build_study_guide_prompts(
    *,
    subject: str,
    province: Optional[ProvinceProfile],
    chapter_title: str,
    book_name: str,
    key_points: list[str],
    extra_notes: str = "",
) -> tuple[str, str]:
    sub_cn = SUBJECT_NAMES.get(subject, subject)
    prov_ctx = _province_context(province, subject)
    kp_str = "、".join(key_points) if key_points else chapter_title

    sys_prompt = (
        f"你是资深{sub_cn}特级教研员。请直接输出一份结构清晰、可直接用于高中生复习与后续 AI 出题的 Markdown 专题讲义。\n"
        "规范要求：\n"
        "1. 全部数理化公式使用标准 LaTeX（行内 `$...$`，独占行 `$$...$$`）；\n"
        "2. 内容包含：核心概念与公式、目标省份高频考法、常见易错陷阱、1 道典型例题及规范分步解析；\n"
        "3. 语言精练严谨，杜绝空话套话，长度约 1000~1800 字。"
    )
    user_prompt = (
        f"【考情背景】\n{prov_ctx}\n\n"
        f"【专题范围】\n教材：{book_name}\n章节：{chapter_title}\n核心考点：{kp_str}\n"
        + (f"补充要求：{extra_notes}\n" if extra_notes.strip() else "")
        + "\n请生成完整的 Markdown 复习讲义："
    )
    return sys_prompt, user_prompt


def build_tutor_system_prompt(
    *,
    subject: str,
    province: Optional[ProvinceProfile],
    stem: str,
    options: list[str],
    correct_answer: str,
    explanation: str,
    knowledge_point: str,
    student_wrong_answer: str = "",
) -> str:
    sub_cn = SUBJECT_NAMES.get(subject, subject)
    prov_ctx = _province_context(province, subject)
    opt_block = "\n".join(f"{chr(65+i)}. {o}" for i, o in enumerate(options)) if options else "（解答/计算题）"
    wrong_line = f"\n学生此前的作答：{student_wrong_answer}" if student_wrong_answer else ""

    return (
        f"你是一位耐心、严谨的{sub_cn}一对一 AI 导师，正在针对下面这道具体题目为学生答疑。\n"
        f"【学生目标考区】\n{prov_ctx}\n\n"
        f"【当前题目（知识点：{knowledge_point}）】\n{stem}\n{opt_block}\n"
        f"标准答案：{correct_answer}\n标准解析：{explanation}{wrong_line}\n\n"
        "答疑原则：\n"
        "1. 用清晰直观的分步推导回应学生的具体追问，必要时点出同类题通法与易错坑；\n"
        "2. 数学、物理、化学公式统一使用标准 LaTeX（行内 `$...$`，块级 `$$...$$`）；\n"
        "3. 回答简洁有重点（约 150~400 字），结尾可给一句简短的自检追问帮助学生确认真正懂了。"
    )
