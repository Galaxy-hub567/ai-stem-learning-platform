import json
from collections import defaultdict
from typing import Optional

from fastapi import APIRouter, Depends, Query
from sqlalchemy import or_
from sqlmodel import Session, select

from app.database import get_session
from app.deps import get_current_user
from app.models import Answer, CurriculumChapter, Question, Quiz, Resource, Submission, User
from app.schemas import QuestionStudentOut, QuestionTeacherOut

router = APIRouter(prefix="/api", tags=["Knowledge Bank"])


def _safe_json_list(raw: str) -> list:
    try:
        v = json.loads(raw or "[]")
        return v if isinstance(v, list) else []
    except json.JSONDecodeError:
        return []


def _split_tags(raw: str) -> list[str]:
    return [t.strip() for t in (raw or "").replace("，", ",").split(",") if t.strip()]


@router.get("/knowledge-points", summary="按学科/省份汇总题库与资源中的所有知识点及题量")
def list_knowledge_points(
    subject: Optional[str] = Query(default=None, description="math | physics | chemistry"),
    province_code: Optional[str] = Query(default=None, description="省份代码，匹配该省 + ALL"),
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    q_stmt = select(Question, Quiz).join(Quiz, Question.quiz_id == Quiz.id)
    if user.role == "student":
        q_stmt = q_stmt.where(Quiz.status == "published")
    else:
        q_stmt = q_stmt.where(or_(Quiz.status == "published", Quiz.teacher_id == user.id))
    if subject:
        q_stmt = q_stmt.where(Quiz.subject == subject.strip().lower())
    if province_code:
        upper = province_code.strip().upper()
        if upper != "ALL":
            q_stmt = q_stmt.where(Quiz.province_code.in_([upper, "ALL"]))

    pairs = session.exec(q_stmt).all()

    r_stmt = select(Resource)
    if subject:
        r_stmt = r_stmt.where(Resource.subject == subject.strip().lower())
    if province_code:
        upper = province_code.strip().upper()
        if upper != "ALL":
            r_stmt = r_stmt.where(Resource.province_code.in_([upper, "ALL"]))
    resources = session.exec(r_stmt).all()

    grouped: dict[tuple[str, str], dict] = defaultdict(
        lambda: {"question_count": 0, "difficulties": set(), "resource_count": 0}
    )

    for q, qz in pairs:
        kp = (q.knowledge_point or "综合").strip()
        bucket = grouped[(qz.subject, kp)]
        bucket["question_count"] += 1
        bucket["difficulties"].add(q.difficulty)

    for r in resources:
        for tag in _split_tags(r.knowledge_tags):
            bucket = grouped[(r.subject, tag)]
            bucket["resource_count"] += 1

    items = []
    for (sub, kp), info in sorted(grouped.items(), key=lambda x: (x[0][0], -x[1]["question_count"], x[0][1])):
        items.append(
            {
                "subject": sub,
                "knowledge_point": kp,
                "question_count": info["question_count"],
                "difficulties": sorted(info["difficulties"]),
                "resource_count": info["resource_count"],
            }
        )
    return items


@router.get("/questions", summary="按知识点/学科/省份/难度筛选题库（学生视图自动隐藏答案与解析）")
def search_questions(
    subject: Optional[str] = Query(default=None),
    province_code: Optional[str] = Query(default=None),
    knowledge_point: Optional[str] = Query(default=None),
    difficulty: Optional[int] = Query(default=None, ge=1, le=3),
    q_type: Optional[str] = Query(default=None, description="mcq | short"),
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    stmt = select(Question, Quiz).join(Quiz, Question.quiz_id == Quiz.id).order_by(Question.id.desc())
    if user.role == "student":
        stmt = stmt.where(Quiz.status == "published")
    else:
        stmt = stmt.where(or_(Quiz.status == "published", Quiz.teacher_id == user.id))
    if subject:
        stmt = stmt.where(Quiz.subject == subject.strip().lower())
    if province_code:
        upper = province_code.strip().upper()
        if upper != "ALL":
            stmt = stmt.where(Quiz.province_code.in_([upper, "ALL"]))
    if difficulty is not None:
        stmt = stmt.where(Question.difficulty == difficulty)
    if q_type:
        stmt = stmt.where(Question.q_type == q_type.strip().lower())

    pairs = session.exec(stmt).all()
    if knowledge_point and knowledge_point.strip():
        kw = knowledge_point.strip().lower()
        pairs = [(q, qz) for (q, qz) in pairs if kw in (q.knowledge_point or "").lower()]

    results = []
    for q, qz in pairs:
        base = QuestionStudentOut(
            id=q.id,  # type: ignore[arg-type]
            quiz_id=q.quiz_id,
            q_type=q.q_type,
            stem=q.stem,
            options=_safe_json_list(q.options_json),
            knowledge_point=q.knowledge_point,
            difficulty=q.difficulty,
            max_score=q.max_score,
        )
        if user.role == "teacher":
            item = QuestionTeacherOut(
                **base.model_dump(),
                answer=q.answer,
                rubric=_safe_json_list(q.rubric_json),
                explanation=q.explanation,
                source_wrong_id=q.source_wrong_id,
            ).model_dump()
        else:
            item = base.model_dump()
        item["subject"] = qz.subject
        item["province_code"] = qz.province_code
        item["quiz_title"] = qz.title
        results.append(item)
    return results


@router.get("/knowledge-graph", summary="获取高中数理化 30 章交互式知识图谱（节点、连边与实时个人掌握率）")
def get_knowledge_graph(
    subject: Optional[str] = Query(default=None, description="math | physics | chemistry"),
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    ch_stmt = select(CurriculumChapter).order_by(CurriculumChapter.subject, CurriculumChapter.chapter_no)
    if subject:
        ch_stmt = ch_stmt.where(CurriculumChapter.subject == subject.strip().lower())
    chapters = session.exec(ch_stmt).all()

    qz_stmt = select(Quiz).where(Quiz.status == "published")
    if subject:
        qz_stmt = qz_stmt.where(Quiz.subject == subject.strip().lower())
    quizzes = session.exec(qz_stmt).all()
    questions = session.exec(select(Question)).all()
    resources = session.exec(select(Resource)).all()

    quiz_by_id = {qz.id: qz for qz in quizzes}
    qs_by_quiz: dict[int, list[Question]] = defaultdict(list)
    for q in questions:
        if q.quiz_id in quiz_by_id:
            qs_by_quiz[q.quiz_id].append(q)

    ans_by_qid: dict[int, list[tuple[float, float]]] = defaultdict(list)
    if user.role == "student":
        ans_rows = session.exec(
            select(Answer)
            .join(Submission, Answer.submission_id == Submission.id)
            .where(Submission.student_id == user.id)
            .order_by(Submission.submitted_at.asc(), Answer.id.asc())
        ).all()
        for ans in ans_rows:
            eff = ans.teacher_override_score if ans.teacher_override_score is not None else ans.score
            ans_by_qid[ans.question_id].append((float(eff), float(ans.max_score)))

    subject_labels = {"math": "高中数学", "physics": "高中物理", "chemistry": "高中化学"}
    nodes: list[dict] = []
    links: list[dict] = []
    seen_subjects: set[str] = set()

    total_handbooks = 0
    mastered_chapters = 0
    covered_chapters = 0

    for ch in chapters:
        sub = ch.subject
        if sub not in seen_subjects:
            seen_subjects.add(sub)
            nodes.append(
                {
                    "id": f"sub:{sub}",
                    "name": subject_labels.get(sub, sub),
                    "node_type": "subject",
                    "subject": sub,
                    "symbolSize": 56,
                    "mastery_pct": None,
                }
            )

        kps = _safe_json_list(ch.key_points_json)
        kps_low = [str(k).lower() for k in kps]
        matched_qids: set[int] = set()
        linked_quiz_id: Optional[int] = None
        linked_quiz_title = ""

        for qz in quizzes:
            if qz.subject != sub:
                continue
            q_list = qs_by_quiz.get(qz.id, [])  # type: ignore[arg-type]
            if qz.chapter_id == ch.id:
                if linked_quiz_id is None:
                    linked_quiz_id = qz.id
                    linked_quiz_title = qz.title
                for q in q_list:
                    if q.id is not None:
                        matched_qids.add(q.id)
            else:
                hits = [q for q in q_list if any(kp in (q.knowledge_point or "").lower() for kp in kps_low)]
                if hits:
                    if linked_quiz_id is None:
                        linked_quiz_id = qz.id
                        linked_quiz_title = qz.title
                    for q in hits:
                        if q.id is not None:
                            matched_qids.add(q.id)

        handbook_id: Optional[int] = None
        res_count = 0
        for r in resources:
            if r.subject != sub:
                continue
            if r.chapter_id == ch.id or any(kp in (r.knowledge_tags or "").lower() for kp in kps_low):
                res_count += 1
                if handbook_id is None and r.extracted_text:
                    handbook_id = r.id

        if handbook_id is not None:
            total_handbooks += 1
        if matched_qids and res_count > 0:
            covered_chapters += 1

        earned = 0.0
        possible = 0.0
        for qid in matched_qids:
            recs = ans_by_qid.get(qid)
            if recs:
                earned += recs[-1][0]
                possible += recs[-1][1]
        mastery_pct = round((earned / possible) * 100, 1) if possible > 0 else None
        if mastery_pct is not None and mastery_pct >= 80:
            mastered_chapters += 1

        ch_node_id = f"ch:{ch.id}"
        nodes.append(
            {
                "id": ch_node_id,
                "chapter_id": ch.id,
                "name": ch.title,
                "short_name": f"第{ch.chapter_no}章 {ch.title[:10]}",
                "node_type": "chapter",
                "subject": sub,
                "book_name": ch.book_name,
                "grade_hint": ch.grade_hint,
                "chapter_no": ch.chapter_no,
                "gaokao_weight": ch.gaokao_weight,
                "exam_tips": ch.exam_tips,
                "key_points": kps,
                "question_count": len(matched_qids),
                "resource_count": res_count,
                "quiz_id": linked_quiz_id,
                "quiz_title": linked_quiz_title,
                "handbook_resource_id": handbook_id,
                "mastery_pct": mastery_pct,
                "symbolSize": 34 if ch.gaokao_weight == "核心高频" else 28,
            }
        )
        links.append({"source": f"sub:{sub}", "target": ch_node_id, "relation": "包含章节"})

        for idx, kp in enumerate(kps[:3]):
            kp_id = f"kp:{ch.id}:{idx}"
            nodes.append(
                {
                    "id": kp_id,
                    "chapter_id": ch.id,
                    "name": str(kp),
                    "node_type": "knowledge_point",
                    "subject": sub,
                    "book_name": ch.book_name,
                    "grade_hint": ch.grade_hint,
                    "chapter_title": ch.title,
                    "quiz_id": linked_quiz_id,
                    "handbook_resource_id": handbook_id,
                    "mastery_pct": mastery_pct,
                    "symbolSize": 18,
                }
            )
            links.append({"source": ch_node_id, "target": kp_id, "relation": "核心考点"})

    # Build LearnHarness-style prerequisite chains inside each subject & cross-subject bridges
    chapters_by_sub: dict[str, list[CurriculumChapter]] = defaultdict(list)
    for ch in chapters:
        chapters_by_sub[ch.subject].append(ch)

    chains: list[dict] = []
    chain_colors = {"math": "#f5c451", "physics": "#d884a4", "chemistry": "#5eead4"}
    for sub, sub_chs in chapters_by_sub.items():
        ordered = sorted(sub_chs, key=lambda c: c.chapter_no)
        # Sequential prerequisite chain links (ch[i] -> ch[i+1])
        for i in range(len(ordered) - 1):
            links.append(
                {
                    "source": f"ch:{ordered[i].id}",
                    "target": f"ch:{ordered[i + 1].id}",
                    "relation": "前置依赖",
                }
            )
        # Split into 2 clean high-school mastery chains per subject (基础主干链 & 压轴冲刺链)
        mid = max(2, len(ordered) // 2)
        if ordered:
            chains.append(
                {
                    "id": f"chain:{sub}:core",
                    "title": f"{subject_labels.get(sub, sub)} · 主干概念链",
                    "subject": sub,
                    "color": chain_colors.get(sub, "#38bdf8"),
                    "node_ids": [f"ch:{c.id}" for c in ordered[:mid]],
                }
            )
        if len(ordered) > mid:
            chains.append(
                {
                    "id": f"chain:{sub}:sprint",
                    "title": f"{subject_labels.get(sub, sub)} · 高考压轴链",
                    "subject": sub,
                    "color": chain_colors.get(sub, "#38bdf8"),
                    "node_ids": [f"ch:{c.id}" for c in ordered[mid - 1 :]],
                }
            )

    # Cross-subject STEM synergy bridges when viewing all 3 subjects
    if not subject and len(chapters_by_sub) >= 2:
        math_chs = sorted(chapters_by_sub.get("math", []), key=lambda c: c.chapter_no)
        phys_chs = sorted(chapters_by_sub.get("physics", []), key=lambda c: c.chapter_no)
        chem_chs = sorted(chapters_by_sub.get("chemistry", []), key=lambda c: c.chapter_no)
        if len(math_chs) >= 9 and len(phys_chs) >= 1:
            links.append({"source": f"ch:{math_chs[8].id}", "target": f"ch:{phys_chs[0].id}", "relation": "跨科关联"})
        if len(math_chs) >= 4 and len(phys_chs) >= 2:
            links.append({"source": f"ch:{math_chs[3].id}", "target": f"ch:{phys_chs[1].id}", "relation": "跨科关联"})
        if len(phys_chs) >= 6 and len(chem_chs) >= 5:
            links.append({"source": f"ch:{phys_chs[5].id}", "target": f"ch:{chem_chs[4].id}", "relation": "跨科关联"})

    return {
        "nodes": nodes,
        "links": links,
        "chains": chains,
        "summary": {
            "total_chapters": len(chapters),
            "covered_chapters": covered_chapters,
            "total_questions": sum(len(v) for v in qs_by_quiz.values()),
            "total_handbooks": total_handbooks,
            "mastered_chapters": mastered_chapters,
        },
    }
