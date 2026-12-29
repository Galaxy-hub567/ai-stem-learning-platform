import csv
import html
import io
import json
from collections import defaultdict
from datetime import datetime
from typing import Optional

from sqlmodel import Session, select

from app.models import Answer, ProvinceProfile, Question, Quiz, Resource, Submission, User, WrongQuestion


def _split_tags(raw: str) -> list[str]:
    return [t.strip() for t in (raw or "").replace("，", ",").split(",") if t.strip()]


def match_recommended_resources(
    session: Session,
    *,
    weak_knowledge_points: list[str],
    province_code: str,
    subject: Optional[str] = None,
    limit: int = 6,
) -> list[dict]:
    """Match curated blogs/videos/lectures against a student's weak knowledge points & province."""
    if not weak_knowledge_points:
        return []
    stmt = select(Resource).order_by(Resource.created_at.desc())
    if subject:
        stmt = stmt.where(Resource.subject == subject)
    rows = session.exec(stmt).all()

    weak_lower = [kp.lower() for kp in weak_knowledge_points]
    prov = province_code.upper()
    scored: list[tuple[int, Resource]] = []

    for r in rows:
        tags = [t.lower() for t in _split_tags(r.knowledge_tags)]
        title_low = r.title.lower()
        hits = 0
        for kp in weak_lower:
            if any(kp in t or t in kp for t in tags) or kp in title_low:
                hits += 2
        if hits == 0:
            continue
        if r.province_code in (prov, "ALL"):
            hits += 1
        if r.resource_type in ("video", "blog"):
            hits += 1
        scored.append((hits, r))

    scored.sort(key=lambda x: (-x[0], -(x[1].id or 0)))
    results = []
    for _, r in scored[:limit]:
        results.append(
            {
                "id": r.id,
                "title": r.title,
                "resource_type": r.resource_type,
                "subject": r.subject,
                "province_code": r.province_code,
                "source_origin": r.source_origin,
                "knowledge_tags": _split_tags(r.knowledge_tags),
                "source_url": r.source_url,
                "description": r.description,
            }
        )
    return results


def build_student_stats(session: Session, student: User, subject: Optional[str] = None) -> dict:
    sub_stmt = (
        select(Submission, Quiz)
        .join(Quiz, Submission.quiz_id == Quiz.id)
        .where(Submission.student_id == student.id)
        .order_by(Submission.submitted_at.asc())
    )
    if subject:
        sub_stmt = sub_stmt.where(Quiz.subject == subject)
    sub_rows = session.exec(sub_stmt).all()

    submission_ids = [s.id for s, _ in sub_rows if s.id is not None]
    score_trend = []
    pct_list = []
    for s, qz in sub_rows:
        pct = round((s.total_score / s.max_score) * 100, 1) if s.max_score > 0 else 0.0
        pct_list.append(pct)
        score_trend.append(
            {
                "submission_id": s.id,
                "quiz_id": qz.id,
                "quiz_title": qz.title,
                "subject": qz.subject,
                "mode": s.mode,
                "score": s.total_score,
                "max_score": s.max_score,
                "accuracy_pct": pct,
                "submitted_at": s.submitted_at.isoformat(),
            }
        )

    kp_stats: dict[str, dict[str, float]] = defaultdict(lambda: {"total": 0, "correct": 0, "earned": 0.0, "possible": 0.0})
    total_answered = 0
    if submission_ids:
        ans_rows = session.exec(
            select(Answer, Question)
            .join(Question, Answer.question_id == Question.id)
            .where(Answer.submission_id.in_(submission_ids))
        ).all()
        for ans, q in ans_rows:
            total_answered += 1
            eff = ans.teacher_override_score if ans.teacher_override_score is not None else ans.score
            kp = q.knowledge_point or "综合"
            kp_stats[kp]["total"] += 1
            kp_stats[kp]["earned"] += float(eff)
            kp_stats[kp]["possible"] += float(ans.max_score)
            if ans.is_correct or (ans.max_score > 0 and eff >= ans.max_score * 0.6):
                kp_stats[kp]["correct"] += 1

    knowledge_radar = []
    for kp, st in sorted(kp_stats.items(), key=lambda x: x[0]):
        rate = round((st["earned"] / st["possible"]) * 100, 1) if st["possible"] > 0 else 0.0
        knowledge_radar.append(
            {
                "knowledge_point": kp,
                "total_questions": int(st["total"]),
                "correct_count": int(st["correct"]),
                "mastery_rate": rate,
            }
        )

    wrong_stmt = (
        select(WrongQuestion, Question, Quiz)
        .join(Question, WrongQuestion.question_id == Question.id)
        .join(Quiz, Question.quiz_id == Quiz.id)
        .where(WrongQuestion.student_id == student.id)
    )
    if subject:
        wrong_stmt = wrong_stmt.where(Quiz.subject == subject)
    wrong_rows = session.exec(wrong_stmt).all()

    total_wrong = len(wrong_rows)
    mastered_wrong = sum(1 for w, _, _ in wrong_rows if w.mastered)
    unmastered_kps = list({q.knowledge_point for w, q, _ in wrong_rows if not w.mastered})
    weak_kps = unmastered_kps or [
        item["knowledge_point"]
        for item in sorted(knowledge_radar, key=lambda x: x["mastery_rate"])[:3]
        if item["mastery_rate"] < 80
    ]

    recommended_resources = match_recommended_resources(
        session,
        weak_knowledge_points=weak_kps,
        province_code=student.province_code,
        subject=subject,
    )

    return {
        "student_id": student.id,
        "display_name": student.display_name,
        "province_code": student.province_code,
        "grade": student.grade,
        "total_submissions": len(sub_rows),
        "total_questions_answered": total_answered,
        "average_accuracy_pct": round(sum(pct_list) / len(pct_list), 1) if pct_list else 0.0,
        "total_wrong_questions": total_wrong,
        "mastered_wrong_questions": mastered_wrong,
        "unmastered_wrong_questions": total_wrong - mastered_wrong,
        "score_trend": score_trend,
        "knowledge_radar": knowledge_radar,
        "weak_knowledge_points": weak_kps,
        "recommended_resources": recommended_resources,
    }


def build_teacher_stats(session: Session, teacher: User) -> dict:
    quizzes = session.exec(select(Quiz).where(Quiz.teacher_id == teacher.id).order_by(Quiz.id.desc())).all()
    quiz_subjects = {q.id: q.subject for q in quizzes if q.id is not None}
    quiz_ids = list(quiz_subjects)

    quiz_summaries = []
    kp_errors: dict[tuple[str, str], dict[str, int]] = defaultdict(lambda: {"total": 0, "wrong": 0})
    pending_review_count = 0

    for qz in quizzes:
        subs = session.exec(select(Submission).where(Submission.quiz_id == qz.id)).all()
        pcts = [round((s.total_score / s.max_score) * 100, 1) if s.max_score > 0 else 0.0 for s in subs]
        quiz_summaries.append(
            {
                "quiz_id": qz.id,
                "title": qz.title,
                "subject": qz.subject,
                "province_code": qz.province_code,
                "status": qz.status,
                "submission_count": len(subs),
                "avg_accuracy_pct": round(sum(pcts) / len(pcts), 1) if pcts else 0.0,
                "max_accuracy_pct": max(pcts) if pcts else 0.0,
                "min_accuracy_pct": min(pcts) if pcts else 0.0,
            }
        )

    if quiz_ids:
        ans_rows = session.exec(
            select(Answer, Question)
            .join(Question, Answer.question_id == Question.id)
            .where(Question.quiz_id.in_(quiz_ids))
        ).all()
        for ans, q in ans_rows:
            key = (quiz_subjects[q.quiz_id], q.knowledge_point)
            kp_errors[key]["total"] += 1
            eff = ans.teacher_override_score if ans.teacher_override_score is not None else ans.score
            if ans.is_correct is False or (ans.max_score > 0 and eff < ans.max_score * 0.6):
                kp_errors[key]["wrong"] += 1
            if q.q_type == "short" and ans.teacher_override_score is None:
                pending_review_count += 1

    high_error_kps = []
    for (subject, kp), st in kp_errors.items():
        err_rate = round((st["wrong"] / st["total"]) * 100, 1) if st["total"] > 0 else 0.0
        high_error_kps.append(
            {"subject": subject, "knowledge_point": kp, "total": st["total"], "wrong": st["wrong"], "error_rate": err_rate}
        )
    high_error_kps.sort(key=lambda x: (-x["error_rate"], -x["wrong"]))

    return {
        "teacher_id": teacher.id,
        "total_quizzes": len(quizzes),
        "published_quizzes": sum(1 for q in quizzes if q.status == "published"),
        "pending_short_review_count": pending_review_count,
        "quiz_summaries": quiz_summaries,
        "high_error_knowledge_points": high_error_kps[:10],
    }


def generate_student_report_markdown(session: Session, student: User, subject: Optional[str] = None) -> str:
    stats = build_student_stats(session, student, subject=subject)
    prov = session.get(ProvinceProfile, student.province_code)
    prov_name = f"{prov.name}（{prov.exam_mode}）" if prov else student.province_code

    wrong_rows = session.exec(
        select(WrongQuestion, Question, Quiz)
        .join(Question, WrongQuestion.question_id == Question.id)
        .join(Quiz, Question.quiz_id == Quiz.id)
        .where(WrongQuestion.student_id == student.id, WrongQuestion.mastered == False)  # noqa: E712
        .order_by(WrongQuestion.wrong_count.desc())
    ).all()

    lines = [
        f"# 个人学习诊断报告 — {student.display_name}",
        "",
        f"- **目标考区**：{prov_name}",
        f"- **年级**：{student.grade}",
        f"- **生成时间**：{datetime.now().strftime('%Y-%m-%d %H:%M')}",
        "",
        "## 一、总体学习概览",
        "",
        "| 指标 | 数值 |",
        "|---|---|",
        f"| 累计完成测验 | {stats['total_submissions']} 次 |",
        f"| 累计作答题数 | {stats['total_questions_answered']} 题 |",
        f"| 平均得分率 | {stats['average_accuracy_pct']}% |",
        f"| 错题总数 / 已掌握 / 待巩固 | {stats['total_wrong_questions']} / {stats['mastered_wrong_questions']} / {stats['unmastered_wrong_questions']} |",
        "",
        "## 二、各知识点掌握率",
        "",
    ]

    if stats["knowledge_radar"]:
        lines.append("| 知识点 | 作答题数 | 正确数 | 掌握率 |")
        lines.append("|---|---:|---:|---:|")
        for item in sorted(stats["knowledge_radar"], key=lambda x: x["mastery_rate"]):
            lines.append(
                f"| {item['knowledge_point']} | {item['total_questions']} | {item['correct_count']} | {item['mastery_rate']}% |"
            )
    else:
        lines.append("暂无测验作答数据。")

    lines.extend(["", "## 三、重点待巩固错题", ""])
    if wrong_rows:
        for idx, (w, q, qz) in enumerate(wrong_rows[:10], 1):
            lines.append(f"### {idx}. [{q.knowledge_point}]（错 {w.wrong_count} 次 · 难度 Level {q.difficulty}）")
            lines.append(f"- **题干**：{q.stem}")
            lines.append(f"- **标准答案**：{q.answer}")
            lines.append(f"- **解析**：{q.explanation}")
            lines.append("")
    else:
        lines.append("当前无未掌握错题，继续保持。")

    lines.extend(["", "## 四、个性化拓展学习资源推荐", ""])
    if stats["recommended_resources"]:
        for r in stats["recommended_resources"]:
            url_part = f" — {r['source_url']}" if r.get("source_url") else ""
            lines.append(f"- **[{r['resource_type']}] {r['title']}**{url_part}")
            if r.get("description"):
                lines.append(f"  - {r['description']}")
    else:
        lines.append("暂无匹配的拓展资源，可前往资源中心按省份与学科浏览。")

    return "\n".join(lines)


def generate_student_report_html(markdown_text: str, title: str) -> str:
    escaped = html.escape(markdown_text)
    return f"""<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<title>{html.escape(title)}</title>
<style>
  body {{ font-family: "Microsoft YaHei", sans-serif; max-width: 820px; margin: 28px auto; padding: 0 20px; color: #18181b; line-height: 1.65; }}
  .toolbar {{ display: flex; justify-content: space-between; align-items: center; padding-bottom: 12px; border-bottom: 1px solid #d4d4d8; margin-bottom: 18px; }}
  button {{ padding: 6px 14px; background: #18181b; color: #fff; border: none; border-radius: 4px; cursor: pointer; }}
  pre {{ white-space: pre-wrap; font-family: "Microsoft YaHei", sans-serif; font-size: 14px; }}
  @media print {{ .toolbar {{ display: none; }} }}
</style>
</head>
<body>
  <div class="toolbar">
    <strong>{html.escape(title)}</strong>
    <button onclick="window.print()">打印 / 另存为 PDF</button>
  </div>
  <pre>{escaped}</pre>
</body>
</html>"""


def generate_class_scores_csv(session: Session, teacher: User, quiz_id: Optional[int] = None) -> bytes:
    stmt = (
        select(Submission, Quiz, User)
        .join(Quiz, Submission.quiz_id == Quiz.id)
        .join(User, Submission.student_id == User.id)
        .where(Quiz.teacher_id == teacher.id)
        .order_by(Submission.submitted_at.desc())
    )
    if quiz_id is not None:
        stmt = stmt.where(Quiz.id == quiz_id)
    rows = session.exec(stmt).all()

    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["提交ID", "试卷ID", "试卷标题", "学科", "试卷考区", "学生ID", "学生姓名", "学生省份", "模式", "得分", "满分", "得分率(%)", "状态", "提交时间"])
    for sub, qz, stu in rows:
        pct = round((sub.total_score / sub.max_score) * 100, 1) if sub.max_score > 0 else 0.0
        writer.writerow([
            sub.id,
            qz.id,
            qz.title,
            qz.subject,
            qz.province_code,
            stu.id,
            stu.display_name,
            stu.province_code,
            sub.mode,
            sub.total_score,
            sub.max_score,
            pct,
            sub.status,
            sub.submitted_at.strftime("%Y-%m-%d %H:%M:%S"),
        ])
    # UTF-8 with BOM so Excel on Windows displays Chinese cleanly
    return buf.getvalue().encode("utf-8-sig")
