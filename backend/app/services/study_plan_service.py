"""Evidence-driven daily tasks. Priority is a ranking policy, never a mastery percentage."""
from collections import defaultdict
import json
from statistics import mean
from urllib.parse import urlencode

from fastapi import HTTPException
from sqlmodel import select

from app.models import (
    ExtractedConceptNode as Node, Flashcard, LearningEvent, LearningSession, LearningTurn,
    PersonalVaultItem as Item, ProvinceProfile, Question, Quiz, StudyPlan, StudyPlanItem, WrongQuestion, utc_now,
)
from app.services import fsrs_service as fsrs
from app.services.personal_service import profile_for, user_timezone
from app.services.personal_vault_service import deep_link, items_for, lock_user, sync_sources

SUBJECTS = {"math": "数学", "physics": "物理", "chemistry": "化学"}


def _facts(db, user):
    p = profile_for(db, user)
    province = db.get(ProvinceProfile, p.target_province_code or user.province_code)
    topics = json.loads(province.high_freq_topics_json)
    cards = db.exec(select(Flashcard).where(Flashcard.user_id == user.id).order_by(Flashcard.due_at)).all()
    wrongs = db.exec(select(WrongQuestion, Question, Quiz).join(
        Question, Question.id == WrongQuestion.question_id,
    ).join(Quiz, Quiz.id == Question.quiz_id).where(
        WrongQuestion.student_id == user.id, WrongQuestion.mastered.is_(False),
    ).order_by(WrongQuestion.last_wrong_at.desc())).all()
    nodes = db.exec(select(Node).where(Node.user_id == user.id).order_by(Node.created_at.desc())).all()
    return p, province, topics, cards, wrongs, nodes


def _matches(topic, text):
    return min(len(topic), len(text)) >= 2 and (topic in text or text in topic)


def _candidates(db, uid, now, province, topics, cards, wrongs, nodes, materials):
    attempts = defaultdict(list)
    for event in db.exec(select(LearningEvent).where(
        LearningEvent.user_id == uid, LearningEvent.event_type == "wrong_attempt",
        LearningEvent.is_correct.is_not(None),
    ).order_by(LearningEvent.occurred_at.desc())):
        attempts[event.wrong_id].append(event.is_correct)

    def task(kind, key, subject, title, minutes, score, evidence, route, label, ref, r=None, curve=None):
        topic = next((t for t in topics.get(subject, []) if _matches(t, title)), None)
        reasons = [evidence]
        if topic:
            score *= 1.1
            reasons.append(dict(kind="province", label=f"{province.name}高频专题", detail=topic))
        return dict(kind=kind, target_key=str(key), subject=subject, title=title[:140],
                    subtitle=evidence["detail"], estimated_minutes=minutes, priority_score=round(score, 5),
                    retrievability=r, sparkline=curve or [], evidence=reasons, target_route=route,
                    action_label=label, source_ref=ref)

    for c in cards:
        if fsrs.utc(c.due_at) > now:
            continue
        r = fsrs.retrievability(c, now)
        days = fsrs.elapsed(c, now)
        evidence = dict(kind="fsrs", label="闪卡已到期", detail=f"距上次复习 {days} 天" if c.last_reviewed_at else "待首次复习",
                        retrievability=r, days_elapsed=days if c.last_reviewed_at else None)
        yield task("fsrs_review", c.id, c.subject, c.front_md.splitlines()[0].strip("* "), 3,
                   1 + (1 - r if r is not None else 0), evidence, f"/me/review?kind=cards&card={c.id}",
                   "复习", {"card_id": c.id, "node_slug": c.source_node_slug}, r,
                   fsrs.build_retention_sparkline(c.fsrs_stability, days) if r is not None else [])
    for w, q, quiz in wrongs:
        recent = attempts[w.id][:10]
        mistakes = recent.count(False)
        detail = f"累计错 {w.wrong_count} 次"
        if recent:
            detail += f"，最近 {len(recent)} 次独立重做中错 {mistakes} 次"
        evidence = dict(kind="wrong", label="尚未掌握", detail=detail, wrong_count=w.wrong_count)
        score = 0.85 + min(w.wrong_count, 5) * 0.05 + (mistakes / len(recent) * 0.5 if recent else 0)
        yield task("wrong_redo", w.id, quiz.subject, q.knowledge_point, 8, score, evidence,
                   f"/me/review?kind=wrong&wrong={w.id}", "重做", {"wrong_id": w.id, "question_id": q.id})
    for n in nodes:
        if n.mastery == "mastered":
            continue
        evidence = dict(kind="concept", label="星图节点", detail="尚未通过独立迁移检验")
        yield task("concept_study", n.id, n.subject, n.title, 10, 0.65, evidence,
                   "/learn?" + urlencode(dict(subject=n.subject, topic=n.title)), "推演",
                   {"node_id": n.id, "node_slug": n.slug})
    for i in materials:
        if i.kind == "lesson" and json.loads(i.metadata_json).get("phase") == "completed":
            continue
        # Unclassified uploads can be read in the vault but cannot supply a subject diagnosis.
        if i.subject not in SUBJECTS:
            continue
        evidence = dict(kind="vault", label="最近收录", detail=f"个人库 · {i.title[:80]}")
        yield task("experiment_revisit" if i.kind == "experiment" else "vault_continue",
                   i.id, i.subject, i.title, 5, 0.4, evidence, deep_link(i), "继续", {"item_id": i.id})


def item_out(item):
    payload = json.loads(item.payload_json)
    if item.session_id:
        payload["target_route"] = f"/learn/{item.session_id}"
    return dict(id=item.id, kind=item.kind, subject=item.subject, status=item.status, **payload)


def today(db, user):
    uid = user.id
    lock_user(db, uid)
    sync_sources(db, uid)
    now = utc_now()
    p, province, topics, cards, wrongs, nodes = _facts(db, user)
    date = now.astimezone(user_timezone(p.timezone_name)).date()
    budget = p.daily_minutes or 30
    plan = db.exec(select(StudyPlan).where(StudyPlan.user_id == uid, StudyPlan.study_date == date)).first()
    if not plan:
        plan = StudyPlan(user_id=uid, study_date=date, daily_minutes=budget, timezone_name=p.timezone_name)
        db.add(plan)
        db.flush()
    plan.daily_minutes, plan.timezone_name = budget, p.timezone_name
    existing = {(i.kind, i.target_key): i for i in db.exec(select(StudyPlanItem).where(
        StudyPlanItem.user_id == uid, StudyPlanItem.plan_id == plan.id,
    ))}
    materials = db.exec(items_for(uid).where(Item.kind.in_(
        ["document", "experiment", "textbook_excerpt", "note", "lesson"],
    )).order_by(Item.updated_at.desc())).all()
    candidates = sorted(_candidates(db, uid, now, province, topics, cards, wrongs, nodes, materials),
                        key=lambda x: -x["priority_score"])
    result, seen, total = [], set(), 0
    for candidate in candidates:
        kind = candidate.pop("kind")
        key = candidate.pop("target_key")
        subject = candidate.pop("subject")
        if subject not in SUBJECTS:
            continue
        item = existing.get((kind, key))
        if item and item.status in {"deferred", "dismissed", "completed"}:
            continue
        identity = (subject, candidate["source_ref"].get("node_slug") or candidate["title"])
        if identity in seen or total + candidate["estimated_minutes"] > budget:
            continue
        if not item:
            item = StudyPlanItem(plan_id=plan.id, user_id=uid, kind=kind, target_key=key, subject=subject)
        if kind == "concept_study":
            candidate["target_route"] += "&plan_item=" + item.id
        item.payload_json = json.dumps(candidate, ensure_ascii=False)
        db.add(item)
        result.append(item_out(item))
        total += candidate["estimated_minutes"]
        seen.add(identity)
        if len(result) == 5:
            break
    history = bool(cards or wrongs or nodes or materials or db.exec(
        select(LearningEvent.id).where(LearningEvent.user_id == uid).limit(1)
    ).first() or db.exec(select(WrongQuestion.id).where(WrongQuestion.student_id == uid).limit(1)).first())
    out = dict(study_date=date, province_name=province.name, grade=user.grade, teaching_style=p.teaching_style,
               daily_minutes_budget=budget, estimated_total_minutes=total, has_real_history=history, items=result,
               summary_note=f"按到期复习和近期记录安排了 {len(result)} 项，预计 {total} 分钟。" if result else
               ("当前预算内暂无待办。" if history else "还没有学习记录。可以先提问或收录一份资料。"))
    db.commit()
    return out


def path(db, user):
    _, province, topics, cards, wrongs, nodes = _facts(db, user)
    now = utc_now()
    stages = []
    for subject, label in SUBJECTS.items():
        for topic in topics.get(subject, []):
            ns = [n for n in nodes if n.subject == subject and _matches(topic, n.title)]
            ws = [w for w, q, quiz in wrongs if quiz.subject == subject and _matches(topic, q.knowledge_point)]
            cs = [c for c in cards if c.subject == subject and (
                c.source_node_slug in {n.slug for n in ns} or _matches(topic, c.front_md.splitlines()[0].strip("* "))
            )]
            due = [c for c in cs if fsrs.utc(c.due_at) <= now]
            rates = [r for c in cs if (r := fsrs.retrievability(c, now)) is not None]
            state = "mastered" if ns and all(n.mastery == "mastered" for n in ns) else (
                "learning" if ws or cs or any(n.mastery == "learning" for n in ns) else "new")
            if ws:
                action, route = "重做错题", f"/me/review?kind=wrong&wrong={ws[0].id}"
            elif due:
                action, route = "复习闪卡", f"/me/review?kind=cards&card={due[0].id}"
            else:
                action, route = "进入讲堂", "/learn?" + urlencode(dict(subject=subject, topic=topic))
            stages.append(dict(subject=subject, subject_label=label, topic=topic,
                               province_weight=f"{province.name}高频专题", mastery_state=state,
                               wrong_unmastered=len(ws), due_cards=len(due), avg_retrievability=mean(rates) if rates else None,
                               recommended_action=action, target_route=route))
    return dict(province_name=province.name, exam_region=province.exam_region, stages=stages)


def owned_task(db, uid, item_id):
    lock_user(db, uid)
    item = db.get(StudyPlanItem, item_id)
    if not item or item.user_id != uid:
        raise HTTPException(404, "研习任务不存在")
    return item


def start(db, uid, item_id):
    item = owned_task(db, uid, item_id)
    if item.status in {"completed", "dismissed"}:
        return item_out(item)
    model = {"concept_study": Node, "wrong_redo": WrongQuestion, "fsrs_review": Flashcard}.get(item.kind, Item)
    target = db.get(model, item.target_key if model == Item else int(item.target_key))
    if not target or (target.student_id if model == WrongQuestion else target.user_id) != uid or getattr(target, "deleted_at", None):
        raise HTTPException(404, "任务来源已删除")
    if model == Node:
        lesson = db.get(LearningSession, item.session_id) if item.session_id else None
        if not lesson or lesson.user_id != uid:
            lesson = LearningSession(user_id=uid, title=target.title, subject=target.subject, phase="teaching")
            db.add(lesson)
            db.flush()
            db.add(LearningTurn(session_id=lesson.id, phase=lesson.phase, role="user",
                                content_md=target.title, mode="user"))
            item.session_id = lesson.id
    item.status = "started"
    db.commit()
    return item_out(item)
