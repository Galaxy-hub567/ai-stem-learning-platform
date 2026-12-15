import json
from datetime import date
from typing import Optional

from fastapi import APIRouter, Depends, Query
from sqlmodel import Session, select

from app.database import get_session
from app.deps import get_current_user
from app.models import (
    Answer,
    CurriculumChapter,
    ProvinceProfile,
    Question,
    Quiz,
    Resource,
    Submission,
    User,
    WrongQuestion,
)

router = APIRouter(prefix="/api/curriculum", tags=["Curriculum & Study Cockpit"])


def _gaokao_countdown(grade: str) -> dict:
    today = date.today()
    # Target Gaokao date is June 7 of graduation year
    grad_offset = {"高三": 0, "高二": 1, "高一": 2}.get(grade, 0)
    target_year = today.year if (today.month < 6 or (today.month == 6 and today.day <= 7)) else today.year + 1
    target_year += grad_offset
    target_date = date(target_year, 6, 7)
    days_left = max(0, (target_date - today).days)
    return {
        "grade": grade or "高三",
        "target_year": target_year,
        "target_date": target_date.isoformat(),
        "days_left": days_left,
    }


def _safe_list(raw: str) -> list[str]:
    try:
        v = json.loads(raw or "[]")
        return v if isinstance(v, list) else []
    except json.JSONDecodeError:
        return []


@router.get("/chapters", summary="获取高中数理化 30 章新课标完整教材目录树")
def list_curriculum_chapters(
    subject: Optional[str] = Query(default=None, description="math | physics | chemistry"),
    grade_hint: Optional[str] = Query(default=None, description="高一 | 高二 | 高三"),
    _user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    stmt = select(CurriculumChapter).order_by(CurriculumChapter.subject, CurriculumChapter.chapter_no)
    if subject:
        stmt = stmt.where(CurriculumChapter.subject == subject.strip().lower())
    if grade_hint:
        stmt = stmt.where(CurriculumChapter.grade_hint == grade_hint.strip())
    rows = session.exec(stmt).all()
    return [
        {
            "id": ch.id,
            "subject": ch.subject,
            "book_name": ch.book_name,
            "grade_hint": ch.grade_hint,
            "chapter_no": ch.chapter_no,
            "title": ch.title,
            "key_points": _safe_list(ch.key_points_json),
            "gaokao_weight": ch.gaokao_weight,
            "exam_tips": ch.exam_tips,
        }
        for ch in rows
    ]


@router.get("/overview", summary="学生个人备考驾驶舱：高考倒计时、30 章教材掌握矩阵与今日推荐学习计划")
def get_curriculum_overview(
    subject: Optional[str] = Query(default=None),
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    ch_stmt = select(CurriculumChapter).order_by(CurriculumChapter.subject, CurriculumChapter.chapter_no)
    if subject:
        ch_stmt = ch_stmt.where(CurriculumChapter.subject == subject.strip().lower())
    chapters = session.exec(ch_stmt).all()

    quizzes = session.exec(select(Quiz).where(Quiz.status == "published")).all()
    questions = session.exec(select(Question)).all()
    resources = session.exec(select(Resource)).all()

    quiz_by_id = {qz.id: qz for qz in quizzes}
    questions_by_quiz: dict[int, list[Question]] = {}
    for q in questions:
        if q.quiz_id in quiz_by_id:
            questions_by_quiz.setdefault(q.quiz_id, []).append(q)

    # Compute per-question student performance if student
    ans_by_qid: dict[int, list[tuple[float, float]]] = {}
    unmastered_wrongs = 0
    if user.role == "student":
        sub_ids = session.exec(select(Submission.id).where(Submission.student_id == user.id)).all()
        if sub_ids:
            for ans in session.exec(select(Answer).where(Answer.submission_id.in_(sub_ids))).all():
                eff = ans.teacher_override_score if ans.teacher_override_score is not None else ans.score
                ans_by_qid.setdefault(ans.question_id, []).append((float(eff), float(ans.max_score)))
        unmastered_wrongs = len(
            session.exec(
                select(WrongQuestion.id).where(
                    WrongQuestion.student_id == user.id,
                    WrongQuestion.mastered == False,  # noqa: E712
                )
            ).all()
        )

    chapter_cards = []
    for ch in chapters:
        kps = _safe_list(ch.key_points_json)
        kps_low = [k.lower() for k in kps]

        # Match published quizzes & questions either by explicit chapter_id or knowledge_point overlap
        matched_quizzes = []
        matched_qids: set[int] = set()
        for qz in quizzes:
            if qz.subject != ch.subject:
                continue
            qz_qs = questions_by_quiz.get(qz.id, [])  # type: ignore[arg-type]
            if qz.chapter_id == ch.id:
                matched_quizzes.append({"id": qz.id, "title": qz.title, "province_code": qz.province_code})
                for q in qz_qs:
                    if q.id is not None:
                        matched_qids.add(q.id)
            else:
                hits = [q for q in qz_qs if any(kp in (q.knowledge_point or "").lower() for kp in kps_low)]
                if hits:
                    matched_quizzes.append({"id": qz.id, "title": qz.title, "province_code": qz.province_code})
                    for q in hits:
                        if q.id is not None:
                            matched_qids.add(q.id)

        matched_res_count = 0
        handbook_resource_id = None
        for r in resources:
            if r.subject != ch.subject:
                continue
            if r.chapter_id == ch.id or any(kp in (r.knowledge_tags or "").lower() for kp in kps_low):
                matched_res_count += 1
                if handbook_resource_id is None and r.extracted_text:
                    handbook_resource_id = r.id
                elif r.chapter_id == ch.id and r.extracted_text:
                    handbook_resource_id = r.id

        answered_count = 0
        earned = 0.0
        possible = 0.0
        for qid in matched_qids:
            recs = ans_by_qid.get(qid)
            if recs:
                answered_count += 1
                last_earned, last_max = recs[-1]
                earned += last_earned
                possible += last_max

        mastery_pct = round((earned / possible) * 100, 1) if possible > 0 else None

        chapter_cards.append(
            {
                "id": ch.id,
                "subject": ch.subject,
                "book_name": ch.book_name,
                "grade_hint": ch.grade_hint,
                "chapter_no": ch.chapter_no,
                "title": ch.title,
                "key_points": kps,
                "gaokao_weight": ch.gaokao_weight,
                "exam_tips": ch.exam_tips,
                "quiz_count": len(matched_quizzes),
                "quizzes": matched_quizzes[:3],
                "question_count": len(matched_qids),
                "resource_count": matched_res_count,
                "handbook_resource_id": handbook_resource_id,
                "answered_count": answered_count,
                "mastery_pct": mastery_pct,
            }
        )

    # Build Today's 3-step Personalized Daily Study Plan
    prov = session.get(ProvinceProfile, user.province_code)
    prov_name = prov.name if prov else user.province_code
    prov_quiz = next(
        (qz for qz in quizzes if qz.province_code == user.province_code),
        quizzes[0] if quizzes else None,
    )
    weakest_chapter = next(
        (c for c in sorted(chapter_cards, key=lambda x: (999 if x["mastery_pct"] is None else x["mastery_pct"], -x["question_count"])) if c["question_count"] > 0),
        None,
    )

    daily_plan = [
        {
            "step": 1,
            "title": f"清零待巩固错题（当前 {unmastered_wrongs} 题）" if unmastered_wrongs > 0 else "浏览错题本或开始首套诊断测验",
            "subtitle": "针对历史错题一键生成变式巩固题，并配合同知识点精讲视频复盘" if unmastered_wrongs > 0 else "完成任意一套专题测验后，系统将自动沉淀你的个人薄弱错题本",
            "duration_min": 5,
            "action_label": "前往错题本" if unmastered_wrongs > 0 else "前往测验中心",
            "target_path": "/wrong" if unmastered_wrongs > 0 else "/exams",
        },
        {
            "step": 2,
            "title": f"攻克重点章节：{weakest_chapter['title']}" if weakest_chapter else "启动 Level 1~3 自适应刷题",
            "subtitle": f"对应 {weakest_chapter['book_name']}（{weakest_chapter['gaokao_weight']}），系统将按答对/答错动态升降题目难度" if weakest_chapter else "按当前省份考情智能抽取题目并实时绘制难度曲线",
            "duration_min": 8,
            "action_label": "进入自适应刷题",
            "target_path": f"/adaptive?subject={weakest_chapter['subject']}" if weakest_chapter else "/adaptive",
        },
        {
            "step": 3,
            "title": f"演练{prov_name}特色专题卷" if prov_quiz else "探索权威免费教材与公开课库",
            "subtitle": f"推荐：{prov_quiz.title}" if prov_quiz else "直达国家中小学智慧教育平台与 B 站名师课程同步复习",
            "duration_min": 12,
            "action_label": "开始本省专题卷" if prov_quiz else "浏览资源中心",
            "target_path": f"/exams/take/{prov_quiz.id}" if prov_quiz else "/knowledge",
        },
    ]

    return {
        "countdown": _gaokao_countdown(user.grade),
        "province_code": user.province_code,
        "province_name": prov_name,
        "total_chapters": len(chapter_cards),
        "total_published_quizzes": len(quizzes),
        "total_pool_questions": sum(len(v) for v in questions_by_quiz.values()),
        "total_resources": len(resources),
        "daily_plan": daily_plan,
        "chapters": chapter_cards,
    }
