"""
Idempotent database initializer and full-scale nationwide STEM seed script.
Populates:
- 32 ProvinceProfiles (全国通用 + 全部 31 省市完整考区)
- 30 CurriculumChapters (高一到高三数学/物理/化学课标目录)
- 4 Test Users (1 Teacher + 3 Students across GD/ZJ/BJ)
- 24 Traceable Learning Resources (10 rich lectures/exam notes + 14 authoritative open platform/video/blog links)
- 12 Full Published STEM Quizzes (60 verified high-school questions with LaTeX & rubrics)
"""
import json
import os
import secrets
import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = Path(getattr(sys, "_MEIPASS", BACKEND_DIR.parent))
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from sqlmodel import Session, select

from app.config import settings
from app.database import create_db_and_tables, engine
from app.models import (
    Classroom,
    ClassroomMember,
    CurriculumChapter,
    ProvinceProfile,
    Question,
    Quiz,
    Resource,
    StudyNote,
    Textbook,
    User,
)
from app.routers.textbooks import _build_local_book_analysis, parse_textbook_chapters
from app.security import hash_password, verify_password
from app.worker_handlers import ensure_system_owner
from app.seed_content import RICH_LECTURES, RICH_QUIZZES
from app.seed_curriculum import CURRICULUM_CHAPTERS
from app.seed_handbooks_30 import EXTRA_CHAPTER_HANDBOOKS
from app.seed_open_directory import OPEN_RESOURCE_DIRECTORY
from app.seed_provinces import PROVINCES
from app.seed_quizzes_chem_extra import CHEM_EXTRA_QUIZZES
from app.seed_quizzes_math_extra import MATH_EXTRA_QUIZZES
from app.seed_quizzes_phys_extra import PHYSICS_EXTRA_QUIZZES
from app.seed_textbooks import BUILTIN_TEXTBOOKS


SEED_USERS = [
    {
        "id": "teacher_1",
        "username": "teacher_zhang",
        "display_name": "张老师（高中数理化教研）",
        "role": "teacher",
        "province_code": "ALL",
        "grade": "高三",
    },
    {
        "id": "student_a",
        "username": "lin_gd",
        "display_name": "林同学（广东·高三）",
        "role": "student",
        "province_code": "GD",
        "grade": "高三",
    },
    {
        "id": "student_b",
        "username": "chen_zj",
        "display_name": "陈同学（浙江·高三）",
        "role": "student",
        "province_code": "ZJ",
        "grade": "高三",
    },
    {
        "id": "student_c",
        "username": "wang_bj",
        "display_name": "王同学（北京·高二）",
        "role": "student",
        "province_code": "BJ",
        "grade": "高二",
    },
]


def _seed_public_curriculum_content(
    session: Session,
    chapter_map: dict[tuple[str, int], int],
    *,
    owner_id: str,
) -> None:
    """
    Idempotently seed official high-school STEM curriculum materials (lectures, handbooks,
    authoritative open links, 30 chapter quizzes / 150 verified questions across math/physics/chemistry,
    and 3 built-in STEM textbooks) owned by `owner_id` (non-login `system_ai` in clean production,
    or `teacher_1` in demo mode). Never creates fake student accounts, notes, or classrooms.
    """
    sample_files = [
        (
            "高中数学：导数在单调性与极值中的应用讲义",
            "lecture",
            "math",
            "GD",
            9,
            "国家课标同步讲义（选必二）",
            "导数,函数单调性,极值与最值,含参讨论",
            "新高考 I 卷核心高频专题讲义，含易错点与恒成立求解策略。",
            PROJECT_ROOT / "sample_data" / "math_derivatives.md",
        ),
        (
            "高中物理：牛顿运动定律与动能定理综合讲义",
            "lecture",
            "physics",
            "ZJ",
            3,
            "国家课标同步讲义（必修一/二）",
            "牛顿第二定律,板块模型,动能定理,机械能守恒",
            "覆盖动力学多过程与功能关系核心模型，附高考大题规范步骤。",
            PROJECT_ROOT / "sample_data" / "physics_mechanics.md",
        ),
        (
            "高中化学：化学反应速率与化学平衡专题笔记",
            "lecture",
            "chemistry",
            "SD",
            5,
            "国家课标同步讲义（选必一）",
            "化学反应速率,化学平衡,勒夏特列原理,平衡常数Kp",
            "聚焦速率影响因素、平衡判据与压强平衡常数 Kp 计算。",
            PROJECT_ROOT / "sample_data" / "chemistry_equilibrium.md",
        ),
    ]
    for title, rtype, sub, prov, ch_no, origin, tags, desc, path in sample_files:
        exists = session.exec(select(Resource).where(Resource.title == title)).first()
        if not exists:
            text = path.read_text(encoding="utf-8") if path.exists() else desc
            session.add(
                Resource(
                    teacher_id=owner_id,
                    title=title,
                    resource_type=rtype,
                    subject=sub,
                    province_code=prov,
                    chapter_id=chapter_map.get((sub, ch_no)),
                    source_origin=origin,
                    knowledge_tags=tags,
                    description=desc,
                    original_filename=path.name,
                    extracted_text=text,
                )
            )
        elif not exists.chapter_id:
            exists.chapter_id = chapter_map.get((sub, ch_no))
            exists.source_origin = origin
            session.add(exists)

    for lec in [*RICH_LECTURES, *EXTRA_CHAPTER_HANDBOOKS]:
        exists = session.exec(select(Resource).where(Resource.title == lec["title"])).first()
        if not exists:
            tags_val = lec["knowledge_tags"]
            tags_str = ",".join(tags_val) if isinstance(tags_val, list) else str(tags_val)
            session.add(
                Resource(
                    teacher_id=owner_id,
                    title=lec["title"],
                    resource_type=lec["resource_type"],
                    subject=lec["subject"],
                    province_code=lec["province_code"],
                    chapter_id=chapter_map.get((lec["subject"], lec["chapter_no"])),
                    source_origin=lec["source_origin"],
                    knowledge_tags=tags_str,
                    description=lec["description"],
                    extracted_text=lec["text"],
                )
            )

    for item in OPEN_RESOURCE_DIRECTORY:
        exists = session.exec(select(Resource).where(Resource.title == item["title"])).first()
        if not exists:
            session.add(
                Resource(
                    teacher_id=owner_id,
                    title=item["title"],
                    resource_type=item["resource_type"],
                    subject=item["subject"],
                    province_code=item["province_code"],
                    source_origin=item["platform"],
                    knowledge_tags=",".join(item["knowledge_tags"]),
                    description=item["description"],
                    source_url=item["source_url"],
                )
            )
    session.commit()

    # All 30 Chapter-Covered Published STEM Quizzes (150 curated questions across math/physics/chemistry)
    all_quizzes = [*RICH_QUIZZES, *MATH_EXTRA_QUIZZES, *PHYSICS_EXTRA_QUIZZES, *CHEM_EXTRA_QUIZZES]
    for spec in all_quizzes:
        exists = session.exec(
            select(Quiz).where(Quiz.subject == spec["subject"], Quiz.title == spec["title"])
        ).first()
        ch_id = chapter_map.get((spec["subject"], spec["chapter_no"]))
        if exists:
            if not exists.chapter_id:
                exists.chapter_id = ch_id
                exists.grade_hint = spec["grade_hint"]
                exists.source_origin = spec["source_origin"]
                session.add(exists)
            continue

        res_row = session.exec(
            select(Resource).where(
                Resource.subject == spec["subject"],
                Resource.extracted_text.is_not(None),  # type: ignore[union-attr]
            )
        ).first()
        qz = Quiz(
            teacher_id=owner_id,
            resource_id=res_row.id if res_row else None,
            chapter_id=ch_id,
            title=spec["title"],
            subject=spec["subject"],
            province_code=spec["province_code"],
            grade_hint=spec["grade_hint"],
            source_origin=spec["source_origin"],
            status="published",
        )
        session.add(qz)
        session.commit()
        session.refresh(qz)

        for dq in spec["questions"]:
            session.add(
                Question(
                    quiz_id=qz.id,  # type: ignore[arg-type]
                    q_type=dq["q_type"],
                    stem=dq["stem"],
                    options_json=json.dumps(dq["options"], ensure_ascii=False),
                    answer=dq["answer"],
                    rubric_json=json.dumps(dq["rubric"], ensure_ascii=False),
                    explanation=dq["explanation"],
                    knowledge_point=dq["knowledge_point"],
                    difficulty=dq["difficulty"],
                    max_score=dq["max_score"],
                )
            )
        session.commit()

    # 3 Built-in Full High-School STEM Textbooks (Math / Physics / Chemistry)
    for tb_spec in BUILTIN_TEXTBOOKS:
        exists_tb = session.exec(select(Textbook).where(Textbook.title == tb_spec["title"])).first()
        if not exists_tb:
            chapters = parse_textbook_chapters(tb_spec["raw_text"])
            tb = Textbook(
                owner_id=owner_id,
                is_public=True,
                title=tb_spec["title"],
                subject=tb_spec["subject"],
                province_code=tb_spec["province_code"],
                grade_hint=tb_spec["grade_hint"],
                source_origin=tb_spec["source_origin"],
                raw_text=tb_spec["raw_text"],
                chapters_json=json.dumps(chapters, ensure_ascii=False),
            )
            analysis = _build_local_book_analysis(tb, chapters, "全国通用（新课标）")
            tb.analysis_json = json.dumps(analysis, ensure_ascii=False)
            session.add(tb)
    session.commit()


def seed_all(target_engine=None) -> None:
    settings.upload_path.mkdir(parents=True, exist_ok=True)
    settings.export_path.mkdir(parents=True, exist_ok=True)
    eng = target_engine or engine
    create_db_and_tables(eng)

    with Session(eng) as session:
        # 1. All 32 Provinces (upsert exam_region on existing rows too)
        for p in PROVINCES:
            existing = session.get(ProvinceProfile, p["code"])
            if not existing:
                session.add(
                    ProvinceProfile(
                        code=p["code"],
                        name=p["name"],
                        exam_region=p["exam_region"],
                        exam_mode=p["exam_mode"],
                        textbook_version=p["textbook_version"],
                        math_style=p["math_style"],
                        physics_style=p["physics_style"],
                        chemistry_style=p["chemistry_style"],
                        high_freq_topics_json=json.dumps(p["high_freq_topics"], ensure_ascii=False),
                    )
                )
            else:
                existing.exam_region = p["exam_region"]
                existing.exam_mode = p["exam_mode"]
                existing.textbook_version = p["textbook_version"]
                session.add(existing)
        session.commit()

        # 2. 30 Curriculum Chapters (idempotent by subject + chapter_no)
        chapter_map: dict[tuple[str, int], int] = {}
        for ch in CURRICULUM_CHAPTERS:
            existing_ch = session.exec(
                select(CurriculumChapter).where(
                    CurriculumChapter.subject == ch["subject"],
                    CurriculumChapter.chapter_no == ch["chapter_no"],
                )
            ).first()
            if not existing_ch:
                row = CurriculumChapter(
                    subject=ch["subject"],
                    book_name=ch["book_name"],
                    grade_hint=ch["grade_hint"],
                    chapter_no=ch["chapter_no"],
                    title=ch["title"],
                    key_points_json=json.dumps(ch["key_points"], ensure_ascii=False),
                    gaokao_weight=ch["gaokao_weight"],
                    exam_tips=ch["exam_tips"],
                )
                session.add(row)
                session.flush()
                chapter_map[(ch["subject"], ch["chapter_no"])] = row.id  # type: ignore[assignment]
            else:
                chapter_map[(ch["subject"], ch["chapter_no"])] = existing_ch.id  # type: ignore[assignment]
        session.commit()

        # 3. Clean start by default: do NOT seed fake demo accounts/notes/classes/quizzes unless SEED_DEMO_DATA=true.
        #    When upgrading a pre-existing database in production (allow_demo_auth=False), still rotate any legacy `123456` demo hashes.
        allow_demo = bool(settings.allow_demo_auth)
        seed_demo = bool(settings.seed_demo_data)
        admin_pw = (os.getenv("ORRERY_ADMIN_PASSWORD") or "").strip()

        if not seed_demo:
            if not allow_demo:
                for demo_u_spec in SEED_USERS:
                    existing_u = session.get(User, demo_u_spec["id"])
                    if not existing_u:
                        continue
                    if demo_u_spec["id"] == "teacher_1" and admin_pw:
                        if not existing_u.password_hash or not verify_password(admin_pw, existing_u.password_hash):
                            existing_u.password_hash = hash_password(admin_pw)
                            session.add(existing_u)
                    elif not existing_u.password_hash or verify_password("123456", existing_u.password_hash):
                        existing_u.password_hash = hash_password(secrets.token_hex(32))
                        session.add(existing_u)
                session.commit()
            if settings.seed_public_catalog:
                sys_owner = ensure_system_owner(session)
                session.commit()
                _seed_public_curriculum_content(session, chapter_map, owner_id=sys_owner)
            return

        if allow_demo:
            default_pw_hash = hash_password("123456")
            for u in SEED_USERS:
                existing_u = session.get(User, u["id"])
                if not existing_u:
                    session.add(User(**u, password_hash=default_pw_hash))
                elif not existing_u.password_hash:
                    existing_u.password_hash = default_pw_hash
                    session.add(existing_u)
        else:
            owner_spec = next(u for u in SEED_USERS if u["id"] == "teacher_1")
            owner = session.get(User, "teacher_1")
            locked_hash = hash_password(admin_pw or secrets.token_hex(32))
            if not owner:
                session.add(User(**owner_spec, password_hash=locked_hash))
            elif not owner.password_hash or verify_password("123456", owner.password_hash):
                owner.password_hash = locked_hash
                session.add(owner)
            elif admin_pw and not verify_password(admin_pw, owner.password_hash):
                owner.password_hash = hash_password(admin_pw)
                session.add(owner)
            # Rotate any pre-existing demo student accounts still using the weak 123456 password
            for demo_sid in ("student_a", "student_b", "student_c"):
                demo_u = session.get(User, demo_sid)
                if demo_u and (not demo_u.password_hash or verify_password("123456", demo_u.password_hash)):
                    demo_u.password_hash = hash_password(secrets.token_hex(32))
                    session.add(demo_u)
        session.commit()

        # 4 & 5 & 8. Seed Public Curriculum Resources, 30 Quizzes (150 questions), and 3 Built-in Textbooks
        _seed_public_curriculum_content(session, chapter_map, owner_id="teacher_1")

        # 6. Seed 2 starter Notion-style personal study notes for student_a (idempotent)
        starter_notes = [
            {
                "title": "高三数学一轮复习：导数含参讨论与切线放缩速记",
                "subject": "math",
                "chapter_no": 9,
                "tags": "导数,含参讨论,切线放缩",
                "pinned": True,
                "content_md": (
                    "# 导数含参分类讨论 4 步模板\n\n"
                    "1. **先定定义域**：遇到 $\\ln x$ 立即标注 $x>0$。\n"
                    "2. **求导并通分**：尽量将分子整理成一次或二次因式，便于判断零点。\n"
                    "3. **常用切线不等式**：\n"
                    "   - $e^x \\ge x + 1$（当且仅当 $x=0$ 取等）\n"
                    "   - $\\ln x \\le x - 1$（当且仅当 $x=1$ 取等）\n"
                    "   - $e^x \\ge ex$（当且仅当 $x=1$ 取等）\n\n"
                    "## 本周个人薄弱提醒\n"
                    "- 容易漏掉参数 $a \\le 0$ 导致导数恒正（无驻点）的分支！"
                ),
            },
            {
                "title": "高中物理电磁感应双杆模型：动量与电荷量核心公式",
                "subject": "physics",
                "chapter_no": 9,
                "tags": "电磁感应,单双杆模型,动量守恒",
                "pinned": False,
                "content_md": (
                    "# 电磁感应双杆模型速查\n\n"
                    "| 物理量 | 常用公式 | 易错注意 |\n"
                    "| --- | --- | --- |\n"
                    "| 感应电荷量 | $q = n\\frac{\\Delta\\Phi}{R_{\\text{总}}}$ | 必须用回路总电阻 |\n"
                    "| 光滑等距双杆 | $m_1v_0 = (m_1+m_2)v_{\\text{共}}$ | 安培力等大反向，合外力为零 |\n"
                    "| 系统总焦耳热 | $Q_{\\text{总}} = \\frac{1}{2}m_1v_0^2 - \\frac{1}{2}(m_1+m_2)v_{\\text{共}}^2$ | 按电阻比例分配给各杆 |\n"
                ),
            },
        ]
        if allow_demo:
            for sn in starter_notes:
                exists_note = session.exec(
                    select(StudyNote).where(StudyNote.user_id == "student_a", StudyNote.title == sn["title"])
                ).first()
                if not exists_note:
                    session.add(
                        StudyNote(
                            user_id="student_a",
                            title=sn["title"],
                            subject=sn["subject"],
                            chapter_id=chapter_map.get((sn["subject"], sn["chapter_no"])),
                            tags=sn["tags"],
                            pinned=sn["pinned"],
                            content_md=sn["content_md"],
                        )
                    )
            session.commit()

        # 7. Seed default Demo Classroom (invite code ZX2026) under teacher_1
        cls = session.exec(select(Classroom).where(Classroom.invite_code == "ZX2026")).first()
        if not cls:
            cls = Classroom(
                name="高三(1)班 · 新高考数理化冲刺班",
                invite_code="ZX2026",
                teacher_id="teacher_1",
                subject="all",
                province_code="GD",
                grade="高三",
                description="内置示范班级（邀请码 ZX2026），支持学生加入、班级成绩统计与高频薄弱点讲评。",
            )
            session.add(cls)
            session.commit()
            session.refresh(cls)
        if allow_demo:
            for sid in ("student_a", "student_b", "student_c"):
                has_mem = session.exec(
                    select(ClassroomMember).where(
                        ClassroomMember.classroom_id == cls.id,
                        ClassroomMember.student_id == sid,
                    )
                ).first()
                if not has_mem:
                    session.add(ClassroomMember(classroom_id=cls.id, student_id=sid))  # type: ignore[arg-type]
            session.commit()


if __name__ == "__main__":
    seed_all()
    print(f"Database initialized successfully: {engine.url.render_as_string(hide_password=True)}")
