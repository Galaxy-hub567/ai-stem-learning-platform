"""
Memory-Driven Live STEM Web & Video Resource Discovery Router (`/api/discover`).

Endpoints:
  - GET  /api/discover/recommended?refresh=false  Personalized weak-topic STEM resources with provenance
  - POST /api/discover/search                     Explicit live STEM resource search
  - POST /api/discover/save-to-vault              1-click idempotent save (deduplicated by URL) to Personal Vault
"""
from __future__ import annotations

from hashlib import sha256
import json
import re
from typing import Any, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlmodel import Session, select

from app.database import get_session
from app.deps import get_current_user
from app.models import (
    ExtractedConceptNode,
    Flashcard,
    PersonalMemory,
    PersonalVaultItem as Item,
    ProvinceProfile,
    Question,
    Quiz,
    User,
    WrongQuestion,
    utc_now,
)
from app.services import personal_vault_service as vault
from app.services.fsrs_service import utc
from app.services.personal_service import profile_for
from app.services.web_research import (
    _strip_pii,
    build_anonymized_stem_query,
    extract_safe_stem_topic,
    is_safe_public_http_url,
    sanitize_search_query,
    search_stem_resources_sync,
)

router = APIRouter(prefix="/api/discover", tags=["Live STEM Resource Discovery"])

VALID_SUBJECTS = ("math", "physics", "chemistry")
_GENERIC_TOPICS = {"综合", "学习记忆", "测试", "练习", "默认", "其他", "未分类"}
_WEAK_MEMORY_KINDS = {"misconception", "weakness", "error_pattern", "pitfall", "strategy"}
_WEAK_MEMORY_HINTS = ("薄弱", "易错", "混淆", "未通过", "错因", "失分", "盲区", "卡点", "遗漏")


class DiscoverSearchRequest(BaseModel):
    query: str = Field(min_length=1, max_length=200)
    subject: Optional[Literal["", "math", "physics", "chemistry"]] = ""
    limit: int = Field(default=6, ge=1, le=12)
    force_refresh: bool = False


class SaveToVaultRequest(BaseModel):
    title: str = Field(min_length=1, max_length=300)
    url: str = Field(min_length=8, max_length=1000)
    snippet: str = Field(default="", max_length=4000)
    subject: Optional[str] = None
    source: str = Field(default="网络公开资料", max_length=120)
    reason: str = Field(default="", max_length=300)
    kind: Optional[str] = None
    author: str = Field(default="", max_length=120)
    duration: str = Field(default="", max_length=32)


def _clean_topic_label(raw: str) -> str:
    text = re.sub(r"[#*_`~>\[\]()（）【】「」]+", " ", str(raw or "")).strip()
    text = re.split(r"[？?！!。；;\n]", text, maxsplit=1)[0].strip()
    text = re.sub(r"\s+", " ", text).strip("：:·,-— ")
    if len(text) < 2 or text in _GENERIC_TOPICS:
        return ""
    return text[:36]


def _normalize_subject(raw: Optional[str]) -> Optional[str]:
    s = (raw or "").strip().lower()
    return s if s in VALID_SUBJECTS else None


def _is_valid_http_url(url: str) -> bool:
    return is_safe_public_http_url(url)


def _collect_personalized_topics(
    db: Session,
    user: User,
    *,
    subject_filter: Optional[str] = None,
    max_topics: int = 3,
) -> tuple[str, str, list[dict[str, str]]]:
    """
    Mine the learner's confirmed PersonalMemory, unmastered WrongQuestions,
    lowest-mastery ExtractedConceptNodes / FSRS Flashcards, and ProvinceProfile
    to pick top 2-3 high-value anonymized weak topics with human-readable provenance.
    """
    profile = profile_for(db, user)
    prov_code = (profile.target_province_code or user.province_code or "GD").strip().upper()
    province = db.get(ProvinceProfile, prov_code) or db.get(ProvinceProfile, "ALL")
    prov_name = province.name if province else prov_code
    exam_region = province.exam_region if province else ""

    norm_filter = _normalize_subject(subject_filter)
    user_redactions = tuple(
        s for s in (getattr(user, "display_name", ""), getattr(user, "username", "")) if s
    )
    topics: list[dict[str, str]] = []
    seen_keys: set[tuple[str, str]] = set()

    def _add_topic(
        subject: str,
        raw_topic: str,
        reason: str,
        source_kind: str,
        *,
        strict_stem_only: bool = False,
    ) -> bool:
        if len(topics) >= max_topics:
            return False
        sub = _normalize_subject(subject)
        if not sub:
            return False
        if norm_filter and sub != norm_filter:
            return False
        if strict_stem_only:
            clean = extract_safe_stem_topic(
                raw_topic, subject=sub, extra_redactions=user_redactions
            )
        else:
            scrubbed = _strip_pii(raw_topic, extra_redactions=user_redactions)
            clean = _clean_topic_label(scrubbed)
        if not clean:
            return False
        dedupe = (sub, clean.lower())
        if dedupe in seen_keys:
            return False
        seen_keys.add(dedupe)
        search_query = build_anonymized_stem_query(
            subject=sub,
            topic=clean,
            exam_region=exam_region,
            grade=user.grade,
            extra_redactions=user_redactions,
        )
        topics.append(
            {
                "subject": sub,
                "topic": clean,
                "reason": reason,
                "source_kind": source_kind,
                "search_query": search_query,
            }
        )
        return True

    # 1. Confirmed PersonalMemory (weaknesses / misconceptions / strategies)
    memories = db.exec(
        select(PersonalMemory)
        .where(
            PersonalMemory.user_id == user.id,
            PersonalMemory.status == "active",
            PersonalMemory.allow_ai.is_(True),
        )
        .order_by(PersonalMemory.updated_at.desc())
        .limit(20)
    ).all()
    for mem in memories:
        if len(topics) >= max_topics:
            break
        is_weak = (mem.kind in _WEAK_MEMORY_KINDS) or any(h in (mem.content or "") for h in _WEAK_MEMORY_HINTS)
        if not is_weak:
            continue
        sub = _normalize_subject(mem.subject) or norm_filter or "math"
        # Privacy: prefer structured concept_key first, then fall back to content — ALWAYS extract strictly canonical STEM term(s)
        concept = extract_safe_stem_topic(mem.concept_key or "", subject=sub, extra_redactions=user_redactions)
        if not concept:
            concept = extract_safe_stem_topic(mem.content or "", subject=sub, extra_redactions=user_redactions)
        if not concept:
            continue
        _add_topic(
            sub,
            concept,
            f"来自你已确认的学习薄弱点：{concept}",
            "personal_memory",
            strict_stem_only=True,
        )

    # 2. Unmastered WrongQuestions (ordered by wrong_count desc, recency desc)
    if len(topics) < max_topics:
        wrong_rows = db.exec(
            select(WrongQuestion, Question, Quiz)
            .join(Question, Question.id == WrongQuestion.question_id)
            .join(Quiz, Quiz.id == Question.quiz_id)
            .where(
                WrongQuestion.student_id == user.id,
                WrongQuestion.mastered.is_(False),
            )
            .order_by(WrongQuestion.wrong_count.desc(), WrongQuestion.last_wrong_at.desc())
            .limit(15)
        ).all()
        for wq, q, quiz in wrong_rows:
            if len(topics) >= max_topics:
                break
            kp = _clean_topic_label(q.knowledge_point)
            if not kp:
                continue
            count_note = f"（累计错 {wq.wrong_count} 次）" if wq.wrong_count >= 2 else ""
            _add_topic(quiz.subject, kp, f"来自你近期错题：{kp}{count_note}", "wrong_question")

    # 3. Lowest-mastery ExtractedConceptNodes (`new` before `learning`)
    if len(topics) < max_topics:
        concept_rows = db.exec(
            select(ExtractedConceptNode)
            .where(
                ExtractedConceptNode.user_id == user.id,
                ExtractedConceptNode.mastery != "mastered",
            )
            .order_by(ExtractedConceptNode.created_at.desc())
            .limit(20)
        ).all()
        concept_rows.sort(key=lambda n: 0 if n.mastery == "new" else 1)
        for node in concept_rows:
            if len(topics) >= max_topics:
                break
            _add_topic(node.subject, node.title, f"来自你知识星图待掌握节点：{node.title}", "concept_mastery")

    # 4. Due or high-lapse FSRS Flashcards
    if len(topics) < max_topics:
        now = utc_now()
        cards = db.exec(
            select(Flashcard)
            .where(Flashcard.user_id == user.id)
            .order_by(Flashcard.fsrs_lapses.desc(), Flashcard.due_at.asc())
            .limit(15)
        ).all()
        for card in cards:
            if len(topics) >= max_topics:
                break
            if card.fsrs_lapses <= 0 and utc(card.due_at) > now:
                continue
            first_line = (card.front_md.splitlines()[0] if card.front_md else "").strip()
            # Privacy: flashcards may contain personal student prose — extract strictly canonical STEM topic(s)
            topic_label = extract_safe_stem_topic(
                first_line, subject=card.subject or "", extra_redactions=user_redactions
            )
            if not topic_label:
                continue
            _add_topic(
                card.subject,
                topic_label,
                f"来自你待巩固复习卡片：{topic_label}",
                "fsrs_card",
                strict_stem_only=True,
            )

    # 5. ProvinceProfile high-frequency exam topics (fills up to 2-3 topics cleanly)
    if len(topics) < max_topics and province:
        try:
            hf_map = json.loads(province.high_freq_topics_json or "{}")
        except Exception:
            hf_map = {}
        if isinstance(hf_map, dict):
            subject_order = [norm_filter] if norm_filter else list(VALID_SUBJECTS)
            max_idx = max((len(hf_map.get(s) or []) for s in subject_order), default=0)
            for idx in range(max_idx):
                if len(topics) >= max_topics:
                    break
                for sub in subject_order:
                    if len(topics) >= max_topics:
                        break
                    sub_topics = hf_map.get(sub) or []
                    if idx < len(sub_topics):
                        tp = _clean_topic_label(str(sub_topics[idx]))
                        if tp:
                            _add_topic(sub, tp, f"来自你的考区高频考点：{prov_name} · {tp}", "province_profile")

    # Absolute fallback if province has no configured high-frequency topics
    if not topics:
        fallback_sub = norm_filter or "math"
        default_tp = {"math": "导数含参讨论", "physics": "电磁感应双杆模型", "chemistry": "化学平衡移动"}[fallback_sub]
        _add_topic(fallback_sub, default_tp, f"来自你的考区高频考点：{prov_name} · {default_tp}", "province_profile")

    return prov_name, exam_region, topics


@router.get("/recommended", summary="基于学习记忆、错题与考区高频考点的实时学习资料推荐")
def get_recommended_resources(
    refresh: bool = Query(default=False, description="是否跳过 24 小时公共缓存强制实时刷新"),
    subject: Optional[str] = Query(default=None, description="可选学科过滤：math | physics | chemistry"),
    limit: int = Query(default=9, ge=1, le=18),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_session),
) -> dict[str, Any]:
    prov_name, exam_region, topics = _collect_personalized_topics(
        db, user, subject_filter=subject, max_topics=3
    )
    per_topic = max(2, min(4, (limit + max(len(topics), 1) - 1) // max(len(topics), 1)))

    items: list[dict[str, Any]] = []
    seen_urls: set[str] = set()
    for t in topics:
        found = search_stem_resources_sync(
            db,
            query=t["search_query"],
            subject=t["subject"],
            limit=per_topic,
            force_refresh=refresh,
        )
        for row in found:
            u = str(row.get("url") or "").strip()
            if not u or u in seen_urls:
                continue
            seen_urls.add(u)
            items.append(
                {
                    "title": str(row.get("title") or ""),
                    "url": u,
                    "source": str(row.get("source") or "公开资料"),
                    "kind": str(row.get("kind") or "article"),
                    "author": str(row.get("author") or ""),
                    "duration": str(row.get("duration") or ""),
                    "snippet": str(row.get("snippet") or ""),
                    "published_at": str(row.get("published_at") or ""),
                    "subject": t["subject"],
                    "topic": t["topic"],
                    "reason": t["reason"],
                    "search_query": t["search_query"],
                    "source_type": str(row.get("source_type") or ""),
                    "is_live": bool(row.get("is_live", True)),
                }
            )
            if len(items) >= limit:
                break
        if len(items) >= limit:
            break

    return {
        "province_name": prov_name,
        "exam_region": exam_region,
        "topics": topics,
        "items": items,
    }


@router.post("/search", summary="显式联网检索高中数理化视频与公开资料")
def search_live_resources(
    body: DiscoverSearchRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_session),
) -> dict[str, Any]:
    raw_query = body.query.strip()
    if not raw_query:
        raise HTTPException(status_code=422, detail="请输入要检索的知识点或主题")
    norm_sub = _normalize_subject(body.subject) or ""
    user_redactions = tuple(
        s for s in (getattr(user, "display_name", ""), getattr(user, "username", "")) if s
    )
    clean_query = sanitize_search_query(raw_query, subject=norm_sub, extra_redactions=user_redactions)
    found = search_stem_resources_sync(
        db,
        query=clean_query,
        subject=norm_sub,
        limit=body.limit,
        force_refresh=body.force_refresh,
    )
    items = [
        {
            "title": str(row.get("title") or ""),
            "url": str(row.get("url") or ""),
            "source": str(row.get("source") or "公开资料"),
            "kind": str(row.get("kind") or "article"),
            "author": str(row.get("author") or ""),
            "duration": str(row.get("duration") or ""),
            "snippet": str(row.get("snippet") or ""),
            "published_at": str(row.get("published_at") or ""),
            "subject": norm_sub,
            "topic": raw_query[:48],
            "reason": f"来自你的联网检索：{raw_query[:48]}",
            "search_query": clean_query,
            "source_type": str(row.get("source_type") or ""),
            "is_live": bool(row.get("is_live", True)),
        }
        for row in found
    ]
    return {
        "query": raw_query,
        "search_query": clean_query,
        "subject": norm_sub,
        "items": items,
    }


@router.post("/save-to-vault", summary="一键将发现的公开学习资料存入个人资料库（按 URL 去重）")
def save_discovered_to_vault(
    body: SaveToVaultRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_session),
) -> dict[str, Any]:
    clean_url = body.url.strip()
    if not _is_valid_http_url(clean_url):
        raise HTTPException(status_code=422, detail="仅支持保存以 http:// 或 https:// 开头的公开链接")

    clean_title = body.title.strip()
    if not clean_title:
        raise HTTPException(status_code=422, detail="资料标题不能为空")

    url_key = f"web:{sha256(clean_url.encode('utf-8')).hexdigest()[:40]}"
    existing = db.exec(
        vault.items_for(user.id).where(
            Item.source_type == "excerpt",
            Item.source_key == url_key,
        )
    ).first()
    if not existing:
        # Also guard against duplicate URLs saved previously under another excerpt key
        candidates = db.exec(
            vault.items_for(user.id).where(Item.source_type == "excerpt")
        ).all()
        for cand in candidates:
            try:
                meta = json.loads(cand.metadata_json or "{}")
            except Exception:
                meta = {}
            if isinstance(meta, dict) and str(meta.get("url") or "").strip() == clean_url:
                existing = cand
                break

    if existing:
        data = vault.item_out(db, existing)
        return {
            "already_saved": True,
            "id": data["id"],
            "title": data["title"],
            "url": clean_url,
            "item": data,
        }

    norm_subject = _normalize_subject(body.subject)
    clean_source = (body.source or "网络公开资料").strip()[:120]
    clean_reason = (body.reason or "").strip()[:300]
    clean_snippet = (body.snippet or "").strip()[:3500]
    clean_author = (body.author or "").strip()[:120]
    clean_duration = (body.duration or "").strip()[:32]

    lines = [
        f"# {clean_title}",
        "",
        f"- 来源：{clean_source}"
        + (f" · 作者：{clean_author}" if clean_author and clean_author != clean_source else "")
        + (f" · 时长：{clean_duration}" if clean_duration else ""),
        f"- 原始链接：{clean_url}",
    ]
    if clean_reason:
        lines.append(f"- 收录依据：{clean_reason}")
    if clean_snippet:
        lines.extend(["", clean_snippet])
    markdown_text = "\n".join(lines).strip()

    metadata = {
        "url": clean_url,
        "source": clean_source,
        "reason": clean_reason,
        "author": clean_author,
        "duration": clean_duration,
        "resource_kind": (body.kind or "article").strip()[:32],
        "origin": "live_discover",
    }

    item = Item(
        user_id=user.id,
        kind="document",
        source_type="excerpt",
        source_key=url_key,
        title=clean_title[:300],
        subject=norm_subject,
        mime_type="text/markdown",
        metadata_json=json.dumps(metadata, ensure_ascii=False),
        content_sha256=sha256(markdown_text.encode("utf-8")).hexdigest(),
        allow_ai=True,
        offline_allowed=True,
    )
    vault.replace_chunks(db, item, markdown_text)
    db.commit()
    data = vault.item_out(db, item)
    return {
        "already_saved": False,
        "id": data["id"],
        "title": data["title"],
        "url": clean_url,
        "item": data,
    }
