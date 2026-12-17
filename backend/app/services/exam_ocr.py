"""
License-Clean STEM Exam & Handwritten Question OCR Pipeline (`exam_ocr.py`).

Multi-strategy clean-room pipeline respecting open-source licenses:
  1. Native PDF text extraction via MIT/BSD `pypdf` (`file_parser._extract_pdf_text`)
     when the PDF already contains clean text (>= 40 chars).
  2. Optional external self-hosted MinerU HTTP microservice adapter if `MINERU_API_URL`
     is explicitly configured in the operator's environment (strictly decoupled!).
  3. Configured multimodal Vision LLM (`generate_markdown_with_llm` with `image_data_url`)
     for photographed exams, screenshots, and handwritten math/physics/chemistry problems,
     returning structured Markdown + LaTeX + split Gaokao sub-questions!
  4. Deterministic regex question splitter (`split_exam_questions`) so even offline /
     native-text PDFs cleanly split into discrete launchable Orrery lesson items.
"""
from __future__ import annotations

import base64
import os
import re
from typing import Any, Optional

from fastapi import HTTPException, UploadFile

from app.llm.providers import ResolvedLLMConfig
from app.llm.service import generate_markdown_with_llm
from app.llm.validator import extract_and_parse_json
from app.services.file_parser import (
    _extract_pdf_text,
    _ocr_images_waterfall,
    _raw_text_len,
    _render_pdf_pages_to_jpeg,
)

IMAGE_MIME_BY_EXT = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
}


def guess_stem_subject(text: str) -> str:
    low = (text or "").lower()
    chem_hits = sum(1 for k in ("化学", "反应", "平衡", "mol", "电极", "氧化", "还原", "分子", "nh3", "ph", "溶液", "有机", "苯", "乙烯") if k in low)
    phys_hits = sum(1 for k in ("物理", "磁场", "电场", "洛伦兹", "斜面", "滑块", "加速度", "动量", "牛顿", "电流", "电阻", "轨道", "力学") if k in low)
    math_hits = sum(1 for k in ("函数", "导数", "极值", "零点", "椭圆", "双曲线", "抛物线", "数列", "不等式", "积分", "三角", "向量", "f(x)") if k in low)
    best = max((chem_hits, "chemistry"), (phys_hits, "physics"), (math_hits, "math"), key=lambda x: x[0])
    return best[1] if best[0] > 0 else "math"


def split_exam_questions(raw_text: str) -> list[dict[str, Any]]:
    """
    Deterministically split a multi-question Chinese exam paper / handout into
    clean individual items (recognizing `1.`, `2、`, `（1）`, `第1题`, `一、`).
    """
    text = (raw_text or "").strip()
    if not text:
        return []

    # Match top-level question numbering at start of line
    pattern = re.compile(r"(?m)^(?=(?:\d{1,2}\s*[.、．]|第\s*\d{1,2}\s*题))")
    parts = [p.strip() for p in pattern.split(text) if p and len(p.strip()) >= 12]
    if not parts:
        parts = [text]

    questions: list[dict[str, Any]] = []
    for idx, body in enumerate(parts[:20], start=1):
        first_line = body.splitlines()[0].strip()
        title = re.sub(r"^\d{1,2}\s*[.、．]\s*", "", first_line)[:60] or f"第 {idx} 题"
        formulas = re.findall(r"\$[^$\n]{1,120}\$", body)
        questions.append(
            {
                "index": idx,
                "subject": guess_stem_subject(body),
                "title": title,
                "question_md": body[:3000],
                "formulas": formulas[:8],
            }
        )
    return questions


def _try_mineru_adapter(raw: bytes, filename: str) -> Optional[str]:
    """Optional external MinerU HTTP service hook (only used if MINERU_API_URL is set)."""
    endpoint = (os.getenv("MINERU_API_URL") or "").strip()
    if not endpoint:
        return None
    try:
        import httpx

        with httpx.Client(timeout=45.0) as client:
            r = client.post(endpoint, files={"file": (filename, raw)})
            if r.status_code == 200:
                data = r.json()
                md = data.get("markdown") or data.get("md_content") or data.get("text")
                if isinstance(md, str) and len(md.strip()) >= 20:
                    return md.strip()
    except Exception:
        return None
    return None


async def ocr_exam_upload(
    file: UploadFile,
    cfg: ResolvedLLMConfig,
    *,
    subject_hint: Optional[str] = None,
) -> dict[str, Any]:
    """
    Parse an uploaded exam photo (PNG/JPG/WEBP) or PDF into structured Markdown + LaTeX
    questions ready to launch directly in Orrery LearnStudio.
    """
    from pathlib import Path

    from app.config import settings as _settings

    filename = Path(file.filename or "exam.png").name
    ext = Path(filename).suffix.lower()
    max_bytes = _settings.max_upload_mb * 1024 * 1024 if _settings.max_upload_mb > 0 else None
    buf = bytearray()
    chunk_size = 1024 * 1024  # 1 MiB chunks
    while True:
        chunk = await file.read(chunk_size)
        if not chunk:
            break
        if max_bytes is not None and len(buf) + len(chunk) > max_bytes:
            raise HTTPException(status_code=413, detail=f"文件体积超过 {_settings.max_upload_mb} MB 限制")
        buf.extend(chunk)
    raw = bytes(buf)
    if not raw:
        raise HTTPException(status_code=400, detail="上传文件为空")

    # Path A: PDF upload (native pypdf -> optional external MinerU adapter)
    if ext == ".pdf":
        mineru_md = _try_mineru_adapter(raw, filename)
        if mineru_md:
            qs = split_exam_questions(mineru_md)
            return {
                "filename": filename,
                "engine": "mineru_adapter",
                "raw_markdown": mineru_md,
                "questions": qs,
            }
        extracted = _extract_pdf_text(raw)
        if _raw_text_len(extracted) >= 40:
            qs = split_exam_questions(extracted)
            return {
                "filename": filename,
                "engine": "pypdf_text",
                "raw_markdown": extracted,
                "questions": qs,
            }
        page_imgs = _render_pdf_pages_to_jpeg(raw)
        if page_imgs:
            ocr_text = _ocr_images_waterfall(page_imgs, cfg=cfg)
            if _raw_text_len(ocr_text) >= 20:
                qs = split_exam_questions(ocr_text)
                return {
                    "filename": filename,
                    "engine": "rapidocr_pdf",
                    "raw_markdown": ocr_text,
                    "questions": qs,
                }
        raise HTTPException(
            status_code=400,
            detail="未能从该 PDF 中识别出有效题目文字，请上传更清晰的 PDF 或截图图片（PNG/JPG）。",
        )

    # Path B: Image upload (PNG / JPG / WEBP) -> Vision LLM structured LaTeX OCR
    if ext not in IMAGE_MIME_BY_EXT:
        raise HTTPException(
            status_code=400,
            detail=f"不支持的试卷格式 {ext}，支持 PDF / PNG / JPG / WEBP",
        )

    b64 = base64.b64encode(raw).decode("ascii")
    data_url = f"data:{IMAGE_MIME_BY_EXT[ext]};base64,{b64}"

    if cfg.source == "unconfigured":
        raise HTTPException(
            status_code=428,
            detail="当前未配置多模态大模型，无法识别试卷图片。请先在「模型设置」中接入支持识图的模型或 ChatGPT OAuth。",
        )

    sys_prompt = (
        "你是高精度的中国高中数理化试卷与手写题 OCR 转录引擎。\n"
        "请逐字准确转录图片中的所有题目、条件、选项与数学/物理/化学公式（行内公式用 $...$，独立公式用 $$...$$），"
        "切勿自行解答或编造图中不存在的条件。\n"
        "严格输出 JSON：\n"
        '{"raw_markdown":"完整转录的 Markdown+LaTeX","questions":[{"index":1,"subject":"math|physics|chemistry","title":"15-35字精炼题目标题","question_md":"完整题干与设问（含$...$公式）","formulas":["$...$"]}]}'
    )
    user_prompt = f"请准确识别这张{subject_hint or '高中数理化'}试卷/草稿图片，拆分出每一道完整题目。"
    raw_out = generate_markdown_with_llm(cfg, sys_prompt, user_prompt, image_data_url=data_url)

    parsed = None
    try:
        parsed = extract_and_parse_json(raw_out)
    except Exception:
        parsed = None

    if isinstance(parsed, dict) and isinstance(parsed.get("questions"), list) and parsed["questions"]:
        norm_qs = []
        for idx, q in enumerate(parsed["questions"][:20], start=1):
            if not isinstance(q, dict):
                continue
            q_md = str(q.get("question_md") or "").strip()
            if not q_md:
                continue
            subj = str(q.get("subject") or "").strip().lower()
            if subj not in {"math", "physics", "chemistry"}:
                subj = subject_hint if subject_hint in {"math", "physics", "chemistry"} else guess_stem_subject(q_md)
            raw_formulas = q.get("formulas")
            formulas = [str(f) for f in raw_formulas[:8]] if isinstance(raw_formulas, list) else []
            norm_qs.append(
                {
                    "index": idx,
                    "subject": subj,
                    "title": str(q.get("title") or q_md.splitlines()[0][:50]).strip(),
                    "question_md": q_md,
                    "formulas": formulas,
                }
            )
        if norm_qs:
            return {
                "filename": filename,
                "engine": f"vision_llm:{cfg.model_name}",
                "raw_markdown": str(parsed.get("raw_markdown") or "\n\n".join(q["question_md"] for q in norm_qs)),
                "questions": norm_qs,
                "preview_data_url": data_url,
            }

    fallback_md = (raw_out or "").strip()
    if (
        not fallback_md
        or fallback_md.startswith("{")
        or fallback_md.startswith("```json")
        or '"question_md"' in fallback_md
        or '"raw_markdown"' in fallback_md
    ):
        raise HTTPException(
            status_code=502,
            detail="识图模型返回的题目数据格式不完整，未能解析出可用题目，请重试或换用其他支持识图的模型。",
        )
    return {
        "filename": filename,
        "engine": f"vision_llm:{cfg.model_name}",
        "raw_markdown": fallback_md,
        "questions": split_exam_questions(fallback_md),
        "preview_data_url": data_url,
    }
