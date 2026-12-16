import io
import uuid
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path

from fastapi import HTTPException, UploadFile, status
from pypdf import PdfReader

from app.config import settings


ALLOWED_EXTENSIONS = {".txt", ".md", ".pdf", ".docx"}


def _decode_text_bytes(raw: bytes) -> str:
    for enc in ("utf-8", "utf-8-sig", "gb18030", "gbk"):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    raise HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail="无法解码文本文件，请保存为 UTF-8 或 GBK 编码后重试",
    )


def _extract_pdf_text(raw: bytes | Path) -> str:
    try:
        reader = PdfReader(raw if isinstance(raw, Path) else io.BytesIO(raw))
        pages = []
        for idx, page in enumerate(reader.pages, start=1):
            body = (page.extract_text() or "").strip()
            if body:
                pages.append(f"[第 {idx} 页]\n{body}")
        text = "\n\n".join(pages)
        return text.strip()
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"PDF 解析失败（可能已加密或损坏）：{exc}",
        ) from exc


def chunk_text_with_provenance(
    text: str,
    *,
    chapter_label: str = "全文",
    chunk_size: int = 900,
    overlap: int = 160,
) -> list[dict]:
    """
    Split long textbook/exam text into overlapping retrievable chunks while preserving
    page markers (`[第 N 页]`) and chapter labels so the back half of long chapters is
    never silently truncated at [:3000].
    """
    clean = (text or "").strip()
    if not clean:
        return []
    import re as _re

    chunks: list[dict] = []
    start = 0
    idx = 0
    total = len(clean)
    last_page = ""
    while start < total:
        end = min(total, start + chunk_size)
        if end < total:
            # Prefer breaking on paragraph or sentence boundary
            boundary = max(
                clean.rfind("\n\n", start + chunk_size // 2, end),
                clean.rfind("。", start + chunk_size // 2, end),
                clean.rfind("\n", start + chunk_size // 2, end),
            )
            if boundary > start + chunk_size // 3:
                end = boundary + 1
        body = clean[start:end].strip()
        if body:
            pages = _re.findall(r"\[第\s*(\d+)\s*页\]", body)
            if pages:
                last_page = f"P{pages[0]}" if len(pages) == 1 else f"P{pages[0]}-P{pages[-1]}"
            idx += 1
            chunks.append(
                {
                    "chunk_index": idx,
                    "chapter_label": chapter_label,
                    "page_hint": last_page or f"段 {idx}",
                    "char_start": start,
                    "char_end": end,
                    "text": body,
                }
            )
        if end >= total:
            break
        start = max(end - overlap, start + 1)
    return chunks


def retrieve_relevant_excerpts(
    *,
    chapters: list[dict] | None,
    raw_text: str,
    chapter_index: int | None,
    query: str,
    max_chars: int = 4800,
    top_k: int = 5,
) -> tuple[str, list[dict]]:
    """
    Retrieve the most relevant chunks across the selected chapter (or entire textbook)
    using lightweight Chinese/math token & bigram overlap — zero external vector DB needed,
    eliminates the legacy [:3000] blind truncation, and attaches traceable provenance labels.
    """
    import re as _re

    source_chunks: list[dict] = []
    ch_list = chapters or []
    if chapter_index is not None and 0 <= chapter_index < len(ch_list):
        ch = ch_list[chapter_index]
        label = str(ch.get("title") or f"第 {chapter_index + 1} 章")
        source_chunks.extend(chunk_text_with_provenance(str(ch.get("content") or ""), chapter_label=label))
    elif ch_list:
        for i, ch in enumerate(ch_list):
            label = str(ch.get("title") or f"第 {i + 1} 章")
            source_chunks.extend(chunk_text_with_provenance(str(ch.get("content") or ""), chapter_label=label))
    if not source_chunks and raw_text:
        source_chunks.extend(chunk_text_with_provenance(raw_text, chapter_label="全文"))

    if not source_chunks:
        return "", []

    def _tokens(s: str) -> set[str]:
        s_low = (s or "").lower()
        words = set(_re.findall(r"[a-z0-9_]+", s_low))
        cjk = "".join(_re.findall(r"[\u4e00-\u9fff]+", s_low))
        bigrams = {cjk[i : i + 2] for i in range(max(0, len(cjk) - 1))}
        chars = set(cjk)
        return words | bigrams | chars

    q_toks = _tokens(query)
    scored: list[tuple[float, int, dict]] = []
    for pos, ch in enumerate(source_chunks):
        c_toks = _tokens(ch["text"])
        if q_toks:
            overlap = len(q_toks & c_toks)
            # Slight bonus for multi-char math/CJK bigrams matching
            score = overlap / max(1.0, (len(q_toks) ** 0.5))
        else:
            score = 0.0
        # Always give opening & closing context a small structural floor
        if pos == 0:
            score += 0.25
        scored.append((score, pos, ch))

    scored.sort(key=lambda item: (-item[0], item[1]))
    chosen = sorted(scored[:top_k], key=lambda item: item[1])

    out_blocks: list[str] = []
    citations: list[dict] = []
    used = 0
    for score, _pos, ch in chosen:
        header = f"【来源：{ch['chapter_label']} · {ch['page_hint']} · 片段 {ch['chunk_index']}】"
        block = f"{header}\n{ch['text']}"
        if used + len(block) > max_chars and out_blocks:
            remain = max_chars - used
            if remain > 180:
                out_blocks.append(block[:remain] + "…")
                citations.append({
                    "chapter": ch["chapter_label"],
                    "page_hint": ch["page_hint"],
                    "chunk_index": ch["chunk_index"],
                    "score": round(score, 3),
                })
            break
        out_blocks.append(block)
        citations.append({
            "chapter": ch["chapter_label"],
            "page_hint": ch["page_hint"],
            "chunk_index": ch["chunk_index"],
            "score": round(score, 3),
        })
        used += len(block) + 2

    return "\n\n".join(out_blocks), citations


def _extract_docx_text(raw: bytes | Path) -> str:
    try:
        with zipfile.ZipFile(raw if isinstance(raw, Path) else io.BytesIO(raw)) as zf:
            xml_bytes = zf.read("word/document.xml")
        root = ET.fromstring(xml_bytes)
        ns = {"w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main"}
        paras = []
        for p in root.findall(".//w:body/w:p", ns):
            txt = "".join(t.text for t in p.findall(".//w:t", ns) if t.text).strip()
            if txt:
                paras.append(txt)
        return "\n".join(paras).strip()
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"DOCX 解析失败：{exc}",
        ) from exc


async def save_and_extract_upload(file: UploadFile) -> tuple[str, str, str]:
    """
    Validate, save under uploads/ with a safe UUID filename, and extract plain text.
    Returns: (relative_file_path, original_filename, extracted_text)
    """
    original_name = Path(file.filename or "").name
    if not original_name:
        raise HTTPException(status_code=400, detail="上传文件名不能为空")

    ext = Path(original_name).suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"不支持的文件格式 {ext}，仅支持：{', '.join(sorted(ALLOWED_EXTENSIONS))}",
        )

    upload_dir = settings.upload_path
    upload_dir.mkdir(parents=True, exist_ok=True)
    safe_name = f"{uuid.uuid4().hex}{ext}"
    dest = upload_dir / safe_name
    max_bytes = settings.max_upload_mb * 1024 * 1024 if settings.max_upload_mb > 0 else None
    total_bytes = 0
    try:
        with dest.open("wb") as out:
            while True:
                chunk = await file.read(4 * 1024 * 1024)
                if not chunk:
                    break
                total_bytes += len(chunk)
                if max_bytes is not None and total_bytes > max_bytes:
                    raise HTTPException(
                        status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                        detail=f"文件体积超过限制（最大 {settings.max_upload_mb} MB）",
                    )
                out.write(chunk)
        if total_bytes == 0:
            raise HTTPException(status_code=400, detail="上传文件内容为空")

        if ext in {".txt", ".md"}:
            extracted = _decode_text_bytes(dest.read_bytes()).strip()
        elif ext == ".pdf":
            extracted = _extract_pdf_text(dest)
        else:
            extracted = _extract_docx_text(dest)

        if len(extracted) < 20:
            raise HTTPException(
                status_code=400,
                detail="未能从文件中提取到足够的有效文本（至少 20 字，扫描版图片 PDF 暂不支持直接提取）",
            )
    except Exception:
        dest.unlink(missing_ok=True)
        raise

    return f"uploads/{safe_name}", original_name, extracted
