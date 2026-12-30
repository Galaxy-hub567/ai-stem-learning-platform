import csv
import html
import io
from collections import Counter, defaultdict
from datetime import datetime
from typing import Optional

from sqlmodel import Session, select

from app.models import ProvinceProfile, Question, Quiz, Resource, Submission, User, WrongQuestion
from app.services.assessment_stats import answer_samples, has_final_score, historical_subject, submission_pct, wrong_history


def _split_tags(raw: str) -> list[str]:
    return [t.strip() for t in (raw or "").replace("，", ",").split(",") if t.strip()]


def match_recommended_resources(
    session: Session,
    *,
    weak_knowledge_points: list[str],
    province_code: str,
    subject: Optional[str] = None,
    limit: int = 6,
    weak_topics: set[tuple[str, str]] | None = None,
) -> list[dict]:
    """Match curated blogs/videos/lectures against a student's weak knowledge points & province."""
    if not weak_knowledge_points:
        return []
    stmt = select(Resource).order_by(Resource.created_at.desc())
    if subject:
        stmt = stmt.where(Resource.subject == subject)
    rows = session.exec(stmt).all()

    prov = province_code.upper()
    scored: list[tuple[int, Resource]] = []

    for r in rows:
        tags = [t.lower() for t in _split_tags(r.knowledge_tags)]
        title_low = r.title.lower()
        hits = 0
        for name in weak_knowledge_points:
            if weak_topics is not None and (r.subject, name) not in weak_topics:
                continue
            kp = name.lower()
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


def _submission_counts(rows: list[Submission]) -> dict[str, int]:
    statuses = Counter(s.status for s in rows)
    graded = sum(has_final_score(s) for s in rows)
    return {
        "total_submissions": len(rows),
        "graded_submissions": graded,
        "pending_submissions": statuses["pending_short_grading"],
        "failed_submissions": statuses["grading_failed"],
        "unscored_submissions": len(rows) - graded - statuses["pending_short_grading"] - statuses["grading_failed"],
        "quiz_fallback_count": sum(not s.quiz_subject for s in rows),
    }


def build_student_stats(session: Session, student: User, subject: Optional[str] = None) -> dict:
    return _student_stats(session, student, subject, wrong_history(session, student.id, subject=subject))


def _student_stats(
    session: Session, student: User, subject: Optional[str],
    wrong_rows: list[tuple[WrongQuestion, Question, str]],
) -> dict:
    sub_stmt = (
        select(Submission, Quiz)
        .join(Quiz, Submission.quiz_id == Quiz.id)
        .where(Submission.student_id == student.id)
        .order_by(Submission.submitted_at, Submission.id)
    )
    if subject:
        sub_stmt = sub_stmt.where(historical_subject() == subject)
    sub_rows = session.exec(sub_stmt).all()
    score_trend = []
    pct_list = []
    for s, qz in sub_rows:
        pct = submission_pct(s)
        if pct is None:
            continue
        pct_list.append(pct)
        score_trend.append(
            {
                "submission_id": s.id,
                "quiz_id": qz.id,
                "quiz_title": qz.title,
                "subject": s.quiz_subject or qz.subject,
                "subject_source": "submission" if s.quiz_subject else "current_quiz",
                "mode": s.mode,
                "score": s.total_score,
                "max_score": s.max_score,
                "accuracy_pct": pct,
                "submitted_at": s.submitted_at.isoformat(),
            }
        )

    kp_stats: dict[tuple[str, str], dict[str, float]] = defaultdict(
        lambda: {"total": 0, "correct": 0, "earned": 0.0, "possible": 0.0}
    )
    total_answered = graded_questions = question_fallbacks = 0
    for sample in answer_samples(session, student, subject):
        total_answered += 1
        if sample.score is None or sample.max_score <= 0:
            continue
        graded_questions += 1
        question_fallbacks += sample.question_fallback
        st = kp_stats[sample.subject, sample.knowledge_point]
        st["total"] += 1
        st["earned"] += sample.score
        st["possible"] += sample.max_score
        st["correct"] += int(bool(sample.correct))

    knowledge_radar = [
        {
            "subject": sub,
            "knowledge_point": kp,
            "total_questions": int(st["total"]),
            "correct_count": int(st["correct"]),
            "mastery_rate": round(st["earned"] / st["possible"] * 100, 1),
        }
        for (sub, kp), st in sorted(kp_stats.items())
    ]
    total_wrong = len(wrong_rows)
    mastered_wrong = sum(1 for w, _, _ in wrong_rows if w.mastered)
    weak_topics = [
        (sub, q.knowledge_point.strip()) for w, q, sub in wrong_rows
        if not w.mastered and q.knowledge_point.strip()
    ] or [
        (item["subject"], item["knowledge_point"])
        for item in sorted(knowledge_radar, key=lambda x: x["mastery_rate"])[:3]
        if item["mastery_rate"] < 80
    ]
    weak_kps = list(dict.fromkeys(kp for _, kp in weak_topics))
    recommended_resources = match_recommended_resources(
        session, weak_knowledge_points=weak_kps, weak_topics=set(weak_topics),
        province_code=student.province_code, subject=subject,
    )

    return {
        "student_id": student.id,
        "display_name": student.display_name,
        "province_code": student.province_code,
        "grade": student.grade,
        **_submission_counts([s for s, _ in sub_rows]),
        "total_questions_answered": total_answered,
        "graded_questions": graded_questions,
        "question_fallback_count": question_fallbacks,
        "average_accuracy_pct": round(sum(pct_list) / len(pct_list), 1) if pct_list else None,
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
    submissions = session.exec(
        select(Submission).join(Quiz, Submission.quiz_id == Quiz.id).where(Quiz.teacher_id == teacher.id)
    ).all()
    by_quiz: dict[int, list[Submission]] = defaultdict(list)
    for sub in submissions:
        by_quiz[sub.quiz_id].append(sub)

    quiz_summaries = []
    for qz in quizzes:
        subs = by_quiz[qz.id]
        pcts = [pct for s in subs if (pct := submission_pct(s)) is not None]
        quiz_summaries.append(
            {
                "quiz_id": qz.id,
                "title": qz.title,
                "subject": qz.subject,
                "submission_subjects": sorted({s.quiz_subject or qz.subject for s in subs}),
                "province_code": qz.province_code,
                "status": qz.status,
                "submission_count": len(subs),
                **_submission_counts(subs),
                "avg_accuracy_pct": round(sum(pcts) / len(pcts), 1) if pcts else None,
                "max_accuracy_pct": max(pcts, default=None),
                "min_accuracy_pct": min(pcts, default=None),
            }
        )

    kp_errors: dict[tuple[str, str], dict[str, int]] = defaultdict(lambda: {"total": 0, "wrong": 0})
    pending_review_count = question_fallbacks = graded_questions = 0
    for sample in answer_samples(session, teacher):
        if sample.score is None:
            if sample.q_type == "short":
                pending_review_count += 1
            continue
        if sample.max_score <= 0:
            continue
        graded_questions += 1
        question_fallbacks += sample.question_fallback
        st = kp_errors[sample.subject, sample.knowledge_point]
        st["total"] += 1
        st["wrong"] += int(not sample.correct)

    high_error_kps = [
        {
            "subject": sub, "knowledge_point": kp, **st,
            "error_rate": round(st["wrong"] / st["total"] * 100, 1),
        }
        for (sub, kp), st in kp_errors.items()
    ]
    high_error_kps.sort(key=lambda x: (-x["error_rate"], -x["wrong"], x["subject"], x["knowledge_point"]))

    return {
        "teacher_id": teacher.id,
        "total_quizzes": len(quizzes),
        "published_quizzes": sum(1 for q in quizzes if q.status == "published"),
        **_submission_counts(submissions),
        "graded_questions": graded_questions,
        "question_fallback_count": question_fallbacks,
        "pending_short_review_count": pending_review_count,
        "quiz_summaries": quiz_summaries,
        "high_error_knowledge_points": high_error_kps[:10],
    }


def generate_student_report_markdown(session: Session, student: User, subject: Optional[str] = None) -> str:
    history = wrong_history(session, student.id, subject=subject)
    stats = _student_stats(session, student, subject, history)
    prov = session.get(ProvinceProfile, student.province_code)
    prov_name = f"{prov.name}（{prov.exam_mode}）" if prov else student.province_code
    wrong_rows = [row for row in history if not row[0].mastered]
    average = stats["average_accuracy_pct"]
    average_label = f"{average}%" if average is not None else "暂无已出分答卷"
    subjects = {"physics": "物理", "math": "数学", "chemistry": "化学"}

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
        f"| 已交 / 已出分 / 待批 / 批改失败 | {stats['total_submissions']} / {stats['graded_submissions']} / {stats['pending_submissions']} / {stats['failed_submissions']} 份 |",
        f"| 已作答 / 已评分 | {stats['total_questions_answered']} / {stats['graded_questions']} 题 |",
        f"| 平均得分率 | {average_label} |",
        f"| 错题总数 / 已掌握 / 待巩固 | {stats['total_wrong_questions']} / {stats['mastered_wrong_questions']} / {stats['unmastered_wrong_questions']} |",
        "",
        "## 二、各知识点掌握率",
        "",
    ]

    if stats["unscored_submissions"]:
        lines.extend([f"{stats['unscored_submissions']} 份答卷缺少可计算的成绩，未计入均分。", ""])
    if stats["question_fallback_count"]:
        lines.extend([f"{stats['question_fallback_count']} 道已评分旧题缺少快照，考点取自当前题目。", ""])
    if stats["quiz_fallback_count"]:
        lines.extend([f"{stats['quiz_fallback_count']} 份旧答卷缺少试卷快照，学科和章节取自当前试卷。", ""])
    if stats["knowledge_radar"]:
        lines.append("| 学科 | 知识点 | 已评分题数 | 正确数 | 掌握率 |")
        lines.append("|---|---|---:|---:|---:|")
        for item in sorted(stats["knowledge_radar"], key=lambda x: x["mastery_rate"]):
            label = subjects.get(item["subject"], item["subject"])
            lines.append(
                f"| {label} | {item['knowledge_point']} | {item['total_questions']} | {item['correct_count']} | {item['mastery_rate']}% |"
            )
    else:
        lines.append("暂无已评分题目。")

    lines.extend(["", "## 三、重点待巩固错题", ""])
    if wrong_rows:
        for idx, (w, q, _) in enumerate(wrong_rows[:10], 1):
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
        pct = submission_pct(sub)
        writer.writerow([
            sub.id,
            qz.id,
            qz.title,
            sub.quiz_subject or qz.subject,
            qz.province_code,
            stu.id,
            stu.display_name,
            stu.province_code,
            sub.mode,
            sub.total_score if pct is not None else None,
            sub.max_score,
            pct,
            sub.status,
            sub.submitted_at.strftime("%Y-%m-%d %H:%M:%S"),
        ])
    # UTF-8 with BOM so Excel on Windows displays Chinese cleanly
    return buf.getvalue().encode("utf-8-sig")
