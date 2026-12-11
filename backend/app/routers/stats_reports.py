from typing import Literal, Optional
from urllib.parse import quote

from fastapi import APIRouter, Depends, Query, Response
from sqlmodel import Session

from app.database import get_session
from app.deps import require_student, require_teacher
from app.models import User
from app.services.stats_report import (
    build_student_stats,
    build_teacher_stats,
    generate_class_scores_csv,
    generate_student_report_html,
    generate_student_report_markdown,
)

router = APIRouter(prefix="/api", tags=["Stats & Reports"])


@router.get("/stats/student", summary="学生学习进度统计（得分趋势、知识点雷达图、薄弱项资源推荐）")
def get_student_stats(
    subject: Optional[str] = Query(default=None),
    student: User = Depends(require_student),
    session: Session = Depends(get_session),
):
    return build_student_stats(session, student, subject=subject)


@router.get("/stats/teacher", summary="教师端试卷作答统计与高频错题知识点汇总")
def get_teacher_stats(
    teacher: User = Depends(require_teacher),
    session: Session = Depends(get_session),
):
    return build_teacher_stats(session, teacher)


@router.get("/reports/student", summary="导出学生个性化学习诊断报告（Markdown 或可打印 PDF 的 HTML）")
def export_student_report(
    fmt: Literal["markdown", "html"] = Query(default="markdown", alias="format"),
    subject: Optional[str] = Query(default=None),
    student: User = Depends(require_student),
    session: Session = Depends(get_session),
):
    md = generate_student_report_markdown(session, student, subject=subject)
    filename = f"study_report_{student.id}.{'md' if fmt == 'markdown' else 'html'}"
    encoded = quote(filename)
    if fmt == "html":
        html_doc = generate_student_report_html(md, title=f"学习诊断报告 - {student.display_name}")
        return Response(
            content=html_doc.encode("utf-8"),
            media_type="text/html; charset=utf-8",
            headers={"Content-Disposition": f"inline; filename*=UTF-8''{encoded}"},
        )
    return Response(
        content=md.encode("utf-8"),
        media_type="text/markdown; charset=utf-8",
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{encoded}"},
    )


@router.get("/reports/class-csv", summary="教师导出班级成绩汇总表（UTF-8 BOM CSV，Excel 直接打开不乱码）")
def export_class_csv(
    quiz_id: Optional[int] = Query(default=None),
    teacher: User = Depends(require_teacher),
    session: Session = Depends(get_session),
):
    csv_bytes = generate_class_scores_csv(session, teacher, quiz_id=quiz_id)
    filename = f"class_scores{'_quiz_' + str(quiz_id) if quiz_id else ''}.csv"
    return Response(
        content=csv_bytes,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f"attachment; filename={filename}"},
    )
