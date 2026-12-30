from __future__ import annotations

import asyncio
import base64
import contextlib
import io
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import threading
import time
from typing import Any, Iterator, Optional
import uuid
import xml.etree.ElementTree as ET
import zipfile

from fastapi import HTTPException, UploadFile, status
from pypdf import PdfReader

from app.config import settings

TEXT_CODE_EXTENSIONS = {
    ".txt",
    ".md",
    ".markdown",
    ".csv",
    ".tex",
    ".c",
    ".h",
    ".cpp",
    ".cc",
    ".hpp",
    ".py",
    ".java",
    ".js",
    ".ts",
    ".html",
    ".json",
}
IMAGE_NOTE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp", ".bmp"}
ALLOWED_EXTENSIONS = TEXT_CODE_EXTENSIONS | {".pdf", ".docx", ".pptx"} | IMAGE_NOTE_EXTENSIONS

_IMAGE_MIME = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".bmp": "image/bmp",
}
_MAX_OCR_PAGES = 16
_MAX_VISION_LLM_PAGES = 6
_OCR_SUBPROCESS_TIMEOUT = 120
_MAX_ZIP_ENTRY_BYTES = 20 * 1024 * 1024
_MAX_ZIP_TOTAL_BYTES = 50 * 1024 * 1024

_PAGE_HEADER_RE = re.compile(r"\[第\s*\d+\s*页\]")
_OCR_THREAD_LOCK = threading.Lock()


class _ZipLimitExceededError(ValueError):
    pass


def _raw_text_len(text: str) -> int:
    """Measure extracted text length excluding synthetic `[第 N 页]` headers and blank newlines."""
    if not text:
        return 0
    cleaned = _PAGE_HEADER_RE.sub("", text)
    cleaned = re.sub(r"[\r\n]+", "", cleaned).strip()
    return len(cleaned)


def _read_zip_entry_bounded(
    zf: zipfile.ZipFile,
    name: str,
    total_state: list[int],
    *,
    max_entry_bytes: int = _MAX_ZIP_ENTRY_BYTES,
    max_total_bytes: int = _MAX_ZIP_TOTAL_BYTES,
) -> bytes:
    """Stream-read a ZIP entry enforcing strict per-entry and archive-wide decompressed byte caps."""
    info = zf.getinfo(name)
    if info.file_size > max_entry_bytes:
        raise _ZipLimitExceededError(f"压缩包内单文件体积超限（上限 {max_entry_bytes // (1024 * 1024)} MB）")
    if total_state[0] + info.file_size > max_total_bytes:
        raise _ZipLimitExceededError(f"压缩包解压总体积超限（上限 {max_total_bytes // (1024 * 1024)} MB）")

    buf = bytearray()
    entry_read = 0
    with zf.open(info, "r") as stream:
        while True:
            chunk = stream.read(65536)
            if not chunk:
                break
            entry_read += len(chunk)
            total_state[0] += len(chunk)
            if entry_read > max_entry_bytes:
                raise _ZipLimitExceededError(
                    f"压缩包内单文件解压体积超限（上限 {max_entry_bytes // (1024 * 1024)} MB）"
                )
            if total_state[0] > max_total_bytes:
                raise _ZipLimitExceededError(
                    f"压缩包解压总体积超限（上限 {max_total_bytes // (1024 * 1024)} MB）"
                )
            buf.extend(chunk)
    return bytes(buf)


@contextlib.contextmanager
def _ocr_process_lock(timeout_s: float = _OCR_SUBPROCESS_TIMEOUT + 30.0) -> Iterator[None]:
    """Serialize local RapidOCR subprocess execution across threads AND Uvicorn worker processes."""
    lock_dir = settings.upload_path.parent
    lock_dir.mkdir(parents=True, exist_ok=True)
    lock_path = lock_dir / ".ocr_worker.lock"
    with _OCR_THREAD_LOCK:
        fd = os.open(str(lock_path), os.O_CREAT | os.O_RDWR)
        locked = False
        try:
            deadline = time.monotonic() + timeout_s
            if os.name == "nt":
                import msvcrt

                while True:
                    try:
                        os.lseek(fd, 0, os.SEEK_SET)
                        msvcrt.locking(fd, msvcrt.LK_NBLCK, 1)
                        locked = True
                        break
                    except OSError:
                        if time.monotonic() >= deadline:
                            raise TimeoutError("等待 OCR 进程锁超时")
                        time.sleep(0.05)
            else:
                import fcntl

                while True:
                    try:
                        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                        locked = True
                        break
                    except BlockingIOError:
                        if time.monotonic() >= deadline:
                            raise TimeoutError("等待 OCR 进程锁超时")
                        time.sleep(0.05)
            yield
        finally:
            if locked:
                try:
                    if os.name == "nt":
                        import msvcrt

                        os.lseek(fd, 0, os.SEEK_SET)
                        msvcrt.locking(fd, msvcrt.LK_UNLCK, 1)
                    else:
                        import fcntl

                        fcntl.flock(fd, fcntl.LOCK_UN)
                except OSError:
                    pass
            try:
                os.close(fd)
            except OSError:
                pass


def _decode_text_bytes(raw: bytes) -> str:
    for enc in ("utf-8", "utf-8-sig", "gb18030", "gbk", "utf-16"):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    raise HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail="无法解码文本文件，请保存为 UTF-8 或 GBK 编码后重试",
    )


def _local_tag(tag: str) -> str:
    return tag.rsplit("}", 1)[-1] if "}" in tag else tag


def _collect_docx_paragraphs(root: ET.Element) -> list[str]:
    """
    Recursively extract text from ALL Word paragraphs — including tables (`w:tbl`),
    text boxes (`w:txbxContent`), and content controls (`w:sdt`) — while skipping
    `<mc:Fallback>` duplicate branches and preserving tabs/line breaks.
    """
    lines: list[str] = []

    def _extract_p_text(p_elem: ET.Element) -> str:
        parts: list[str] = []

        def _walk_inline(node: ET.Element) -> None:
            tag = _local_tag(node.tag)
            if tag == "Fallback":
                return
            if tag == "t" and node.text:
                parts.append(node.text)
            elif tag == "tab":
                parts.append("\t")
            elif tag in {"br", "cr"}:
                parts.append("\n")
            elif tag == "txbxContent":
                # Nested text boxes inside a paragraph will be picked up cleanly as separate paragraphs
                return
            for child in node:
                _walk_inline(child)

        _walk_inline(p_elem)
        return "".join(parts).strip()

    def _walk_blocks(node: ET.Element) -> None:
        tag = _local_tag(node.tag)
        if tag == "Fallback":
            return
        if tag == "p":
            txt = _extract_p_text(node)
            if txt:
                lines.append(txt)
            # Still descend into any nested text boxes (`txbxContent`) inside drawings
            for child in node:
                _walk_blocks(child)
            return
        for child in node:
            _walk_blocks(child)

    _walk_blocks(root)
    return lines


def _extract_docx_text(raw: bytes | Path) -> str:
    try:
        with zipfile.ZipFile(raw if isinstance(raw, Path) else io.BytesIO(raw)) as zf:
            names = set(zf.namelist())
            xml_parts: list[str] = []
            if "word/document.xml" in names:
                xml_parts.append("word/document.xml")
            for extra in sorted(names):
                if re.fullmatch(r"word/(header|footer)\d*\.xml", extra) or extra in {
                    "word/footnotes.xml",
                    "word/endnotes.xml",
                }:
                    xml_parts.append(extra)
            if not xml_parts:
                return ""
            paras: list[str] = []
            total_bytes = [0]
            for part in xml_parts:
                try:
                    part_bytes = _read_zip_entry_bounded(zf, part, total_bytes)
                    root = ET.fromstring(part_bytes)
                except _ZipLimitExceededError:
                    raise
                except Exception:
                    continue
                paras.extend(_collect_docx_paragraphs(root))
            return "\n".join(paras).strip()
    except _ZipLimitExceededError as exc:
        raise HTTPException(
            status_code=413,
            detail=f"DOCX 文件解压体积超限（疑似异常压缩包）：{exc}",
        ) from exc
    except HTTPException:
        raise
    except zipfile.BadZipFile as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="DOCX 文件格式无效（旧版 .doc 请先另存为 .docx 或 PDF 后再上传）",
        ) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"DOCX 解析失败：{exc}",
        ) from exc


def _extract_zip_embedded_images(
    raw: bytes | Path,
    media_prefix: str,
    *,
    max_images: int = _MAX_OCR_PAGES,
) -> list[tuple[str, bytes]]:
    """Extract embedded images (e.g. `word/media/*` or `ppt/media/*`) from an Office zip archive."""
    images: list[tuple[str, bytes]] = []
    try:
        with zipfile.ZipFile(raw if isinstance(raw, Path) else io.BytesIO(raw)) as zf:
            media_files = sorted(
                n
                for n in zf.namelist()
                if n.startswith(media_prefix) and Path(n).suffix.lower() in IMAGE_NOTE_EXTENSIONS
            )
            total_bytes = [0]
            for name in media_files[:max_images]:
                blob = _read_zip_entry_bounded(zf, name, total_bytes)
                if len(blob) >= 512:
                    images.append((Path(name).suffix.lower(), blob))
    except _ZipLimitExceededError as exc:
        raise HTTPException(
            status_code=413,
            detail=f"文档内嵌媒体解压体积超限：{exc}",
        ) from exc
    except HTTPException:
        raise
    except Exception:
        return []
    return images


def _extract_pptx_text(raw: bytes | Path) -> str:
    try:
        with zipfile.ZipFile(raw if isinstance(raw, Path) else io.BytesIO(raw)) as zf:
            slide_files = [
                n for n in zf.namelist() if re.fullmatch(r"ppt/slides/slide\d+\.xml", n)
            ]
            slide_files.sort(key=lambda s: int(re.search(r"(\d+)\.xml$", s).group(1)))  # type: ignore[union-attr]
            notes_map: dict[int, str] = {}
            for n in zf.namelist():
                m = re.fullmatch(r"ppt/notesSlides/notesSlide(\d+)\.xml", n)
                if m:
                    notes_map[int(m.group(1))] = n

            pages: list[str] = []
            total_bytes = [0]
            for idx, slide_name in enumerate(slide_files, start=1):
                try:
                    slide_bytes = _read_zip_entry_bounded(zf, slide_name, total_bytes)
                    root = ET.fromstring(slide_bytes)
                except _ZipLimitExceededError:
                    raise
                except Exception:
                    continue
                slide_lines: list[str] = []
                for p in root.iter():
                    if _local_tag(p.tag) != "p":
                        continue
                    runs = [t.text for t in p.iter() if _local_tag(t.tag) == "t" and t.text]
                    line = "".join(runs).strip()
                    if line:
                        slide_lines.append(line)
                note_path = notes_map.get(idx)
                if note_path:
                    try:
                        note_bytes = _read_zip_entry_bounded(zf, note_path, total_bytes)
                        nroot = ET.fromstring(note_bytes)
                        note_runs = [
                            t.text.strip()
                            for t in nroot.iter()
                            if _local_tag(t.tag) == "t" and t.text and t.text.strip()
                        ]
                        note_txt = " ".join(note_runs).strip()
                        if note_txt and len(note_txt) > 3:
                            slide_lines.append(f"【备注】{note_txt}")
                    except _ZipLimitExceededError:
                        raise
                    except Exception:
                        pass
                if slide_lines:
                    pages.append(f"[第 {idx} 页]\n" + "\n".join(slide_lines))
            return "\n\n".join(pages).strip()
    except _ZipLimitExceededError as exc:
        raise HTTPException(
            status_code=413,
            detail=f"PPTX 文件解压体积超限（疑似异常压缩包）：{exc}",
        ) from exc
    except HTTPException:
        raise
    except zipfile.BadZipFile as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="PPTX 文件格式无效（旧版 .ppt 请先另存为 .pptx 或 PDF 后再上传）",
        ) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"PPTX 解析失败：{exc}",
        ) from exc


def _extract_pdf_text_pdfium(raw: bytes | Path) -> str:
    """Fallback native PDF text extraction via PDFium (recovers CMap/CID Chinese fonts)."""
    try:
        import pypdfium2 as pdfium
    except Exception:
        return ""
    try:
        doc = pdfium.PdfDocument(str(raw) if isinstance(raw, Path) else raw)
        try:
            pages: list[str] = []
            for idx in range(len(doc)):
                page = doc[idx]
                try:
                    textpage = page.get_textpage()
                    try:
                        body = (textpage.get_text_bounded() or "").strip()
                    finally:
                        textpage.close()
                finally:
                    page.close()
                if body:
                    pages.append(f"[第 {idx + 1} 页]\n{body}")
            return "\n\n".join(pages).strip()
        finally:
            doc.close()
    except Exception:
        return ""


def _render_pdf_pages_to_jpeg(
    raw: bytes | Path,
    *,
    max_pages: int = _MAX_OCR_PAGES,
    dpi: int = 150,
) -> list[tuple[str, bytes]]:
    """Render PDF pages to compact JPEG bytes via PDFium (BSD/Apache-2.0) for OCR / Vision fallback."""
    try:
        import pypdfium2 as pdfium
    except Exception:
        return []
    images: list[tuple[str, bytes]] = []
    try:
        doc = pdfium.PdfDocument(str(raw) if isinstance(raw, Path) else raw)
        try:
            total = min(len(doc), max_pages)
            for idx in range(total):
                page = doc[idx]
                try:
                    # Strictly cap longest pixel edge to 1800px so oversized PDFs never OOM 2GiB servers
                    w_pt, h_pt = page.get_size()
                    longest_pt = max(w_pt, h_pt, 1.0)
                    scale = min(dpi / 72.0, 1800.0 / longest_pt)
                    scale = max(scale, 1.0 / longest_pt)
                    bitmap = page.render(scale=scale)
                    try:
                        pil_img = bitmap.to_pil().convert("RGB")
                    finally:
                        bitmap.close()
                finally:
                    page.close()
                buf = io.BytesIO()
                pil_img.save(buf, format="JPEG", quality=84)
                images.append((".jpg", buf.getvalue()))
        finally:
            doc.close()
    except Exception:
        return []
    return images


def _extract_pdf_text(raw: bytes | Path) -> str:
    pypdf_err: Optional[Exception] = None
    pypdf_text = ""
    try:
        reader = PdfReader(raw if isinstance(raw, Path) else io.BytesIO(raw))
        pages = []
        for idx, page in enumerate(reader.pages, start=1):
            body = (page.extract_text() or "").strip()
            if body:
                pages.append(f"[第 {idx} 页]\n{body}")
        pypdf_text = "\n\n".join(pages).strip()
    except Exception as exc:
        pypdf_err = exc

    pypdf_raw_len = _raw_text_len(pypdf_text)
    if pypdf_raw_len >= 20:
        return pypdf_text

    # Fallback to PDFium native text layer (recovers broken CIDFont/ToUnicode Chinese PDFs)
    pdfium_text = _extract_pdf_text_pdfium(raw)
    if _raw_text_len(pdfium_text) >= pypdf_raw_len:
        return pdfium_text

    if pypdf_err is not None and not pypdf_text:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"PDF 解析失败（可能已加密或损坏）：{pypdf_err}",
        ) from pypdf_err
    return pypdf_text


def _try_mineru_pdf_ocr(raw: bytes, filename: str) -> str:
    endpoint = (os.getenv("MINERU_API_URL") or "").strip()
    if not endpoint:
        return ""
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
        return ""
    return ""


def run_local_rapidocr_on_images(images: list[tuple[str, bytes]]) -> str:
    """
    Run offline RapidOCR on page/note images inside a short-lived child process so
    long-lived FastAPI workers hold 0 MiB of resident ONNX Runtime memory.
    """
    if not images:
        return ""
    backend_root = Path(__file__).resolve().parents[2]
    with tempfile.TemporaryDirectory(prefix="orrery_ocr_") as tmp_dir:
        tmp = Path(tmp_dir)
        paths: list[str] = []
        for idx, (ext, blob) in enumerate(images[:_MAX_OCR_PAGES], start=1):
            safe_ext = ext if ext in IMAGE_NOTE_EXTENSIONS else ".jpg"
            p = tmp / f"page_{idx:03d}{safe_ext}"
            p.write_bytes(blob)
            paths.append(str(p))

        frozen = getattr(sys, "frozen", False)
        result_file = tmp / "result.json"
        argv = (
            [sys.executable, "--orrery-ocr-worker", str(result_file), *paths]
            if frozen else [sys.executable, "-m", "app.services.ocr_worker", *paths]
        )
        try:
            with _ocr_process_lock():
                proc = subprocess.run(
                    argv,
                    cwd=str(backend_root),
                    capture_output=True,
                    text=True,
                    encoding="utf-8",
                    errors="replace",
                    timeout=_OCR_SUBPROCESS_TIMEOUT,
                )
        except Exception:
            return ""

        if proc.returncode != 0:
            return ""
        try:
            # Take last JSON line in case a library emitted a stdout notice
            output = result_file.read_text(encoding="utf-8") if frozen else proc.stdout
            last_line = output.strip().splitlines()[-1]
            payload = json.loads(last_line)
        except Exception:
            return ""
        if not payload.get("ok"):
            return ""

        blocks: list[str] = []
        multi = len(paths) > 1
        for page_obj in payload.get("pages") or []:
            txt = str(page_obj.get("text") or "").strip()
            if not txt:
                continue
            pno = page_obj.get("page")
            blocks.append(f"[第 {pno} 页]\n{txt}" if multi else txt)
        return "\n\n".join(blocks).strip()


def _run_vision_llm_ocr_on_images(
    images: list[tuple[str, bytes]],
    cfg: Any,
) -> str:
    """Fallback multimodal Vision LLM transcription for handwritten/formula-heavy pages."""
    if not images or cfg is None or getattr(cfg, "source", "unconfigured") == "unconfigured":
        return ""
    try:
        from app.llm.service import generate_markdown_with_llm
    except Exception:
        return ""

    sys_prompt = (
        "你是高精度的学习笔记、课本与课件 OCR 转录引擎。"
        "请准确转录图片中的全部文字、标题、代码块（用 ``` 代码块保留缩进）和数理化公式（行内用 $...$，独立用 $$...$$）。"
        "只输出忠实转录后的清晰 Markdown 正文，不要闲聊或编造图片中不存在的内容。"
    )
    blocks: list[str] = []
    multi = len(images) > 1
    for idx, (ext, blob) in enumerate(images[:_MAX_VISION_LLM_PAGES], start=1):
        mime = _IMAGE_MIME.get(ext.lower(), "image/jpeg")
        data_url = f"data:{mime};base64,{base64.b64encode(blob).decode('ascii')}"
        try:
            out = generate_markdown_with_llm(
                cfg,
                sys_prompt,
                f"请准确转录这张学习资料图片（第 {idx} 页）的全部文字、公式与代码。",
                image_data_url=data_url,
            )
            clean = (out or "").strip()
            if clean:
                blocks.append(f"[第 {idx} 页]\n{clean}" if multi else clean)
        except Exception:
            continue
    return "\n\n".join(blocks).strip()


def _ocr_images_waterfall(
    images: list[tuple[str, bytes]],
    *,
    cfg: Any = None,
) -> str:
    if not images:
        return ""
    local_text = run_local_rapidocr_on_images(images)
    if _raw_text_len(local_text) >= 20:
        return local_text
    vision_text = _run_vision_llm_ocr_on_images(images, cfg)
    if _raw_text_len(vision_text) > _raw_text_len(local_text):
        return vision_text
    return local_text


def extract_file_text_sync(
    file_path: Path,
    ext: str,
    *,
    original_name: str = "",
    cfg: Any = None,
) -> str:
    """
    Universal synchronous extractor supporting:
      - Plain text & code notes (.txt, .md, .c, .cpp, .py, .java, .js, .ts, .tex, ...)
      - Word .docx (paragraphs, tables, text boxes, content controls + embedded image OCR fallback)
      - PowerPoint .pptx (slides + speaker notes + embedded image OCR fallback)
      - PDF (pypdf -> PyMuPDF CMap/CID text -> MinerU -> RapidOCR subprocess -> Vision LLM)
      - Note images (.png, .jpg, .jpeg, .webp, .bmp -> RapidOCR subprocess -> Vision LLM)
    """
    norm_ext = (ext or file_path.suffix).lower()
    if norm_ext in TEXT_CODE_EXTENSIONS:
        return _decode_text_bytes(file_path.read_bytes()).strip()

    if norm_ext in IMAGE_NOTE_EXTENSIONS:
        blob = file_path.read_bytes()
        return _ocr_images_waterfall([(norm_ext, blob)], cfg=cfg)

    if norm_ext == ".docx":
        extracted = _extract_docx_text(file_path)
        if len(extracted) >= 20:
            return extracted
        emb = _extract_zip_embedded_images(file_path, "word/media/")
        if emb:
            ocr_txt = _ocr_images_waterfall(emb, cfg=cfg)
            if len(ocr_txt) > len(extracted):
                return ocr_txt
        return extracted

    if norm_ext == ".pptx":
        extracted = _extract_pptx_text(file_path)
        if _raw_text_len(extracted) >= 20:
            return extracted
        emb = _extract_zip_embedded_images(file_path, "ppt/media/")
        if emb:
            ocr_txt = _ocr_images_waterfall(emb, cfg=cfg)
            if _raw_text_len(ocr_txt) > _raw_text_len(extracted):
                return ocr_txt
        return extracted

    if norm_ext == ".pdf":
        extracted = _extract_pdf_text(file_path)
        if _raw_text_len(extracted) >= 20:
            return extracted
        mineru_txt = _try_mineru_pdf_ocr(file_path.read_bytes(), original_name or file_path.name)
        if _raw_text_len(mineru_txt) >= 20:
            return mineru_txt
        page_imgs = _render_pdf_pages_to_jpeg(file_path)
        if page_imgs:
            ocr_txt = _ocr_images_waterfall(page_imgs, cfg=cfg)
            if _raw_text_len(ocr_txt) > _raw_text_len(extracted):
                return ocr_txt
        return extracted

    raise HTTPException(
        status_code=400,
        detail=f"不支持的文件格式 {norm_ext}，支持 PDF、DOCX、PPTX、TXT/MD/代码文件及常见图片格式",
    )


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

    chunks: list[dict] = []
    start = 0
    idx = 0
    total = len(clean)
    last_page = ""
    while start < total:
        end = min(total, start + chunk_size)
        if end < total:
            boundary = max(
                clean.rfind("\n\n", start + chunk_size // 2, end),
                clean.rfind("。", start + chunk_size // 2, end),
                clean.rfind("\n", start + chunk_size // 2, end),
            )
            if boundary > start + chunk_size // 3:
                end = boundary + 1
        body = clean[start:end].strip()
        if body:
            pages = re.findall(r"\[第\s*(\d+)\s*页\]", body)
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
        words = set(re.findall(r"[a-z0-9_]+", s_low))
        cjk = "".join(re.findall(r"[\u4e00-\u9fff]+", s_low))
        bigrams = {cjk[i : i + 2] for i in range(max(0, len(cjk) - 1))}
        chars = set(cjk)
        return words | bigrams | chars

    q_toks = _tokens(query)
    scored: list[tuple[float, int, dict]] = []
    for pos, ch in enumerate(source_chunks):
        c_toks = _tokens(ch["text"])
        if q_toks:
            overlap = len(q_toks & c_toks)
            score = overlap / max(1.0, (len(q_toks) ** 0.5))
        else:
            score = 0.0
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


async def save_and_extract_upload(
    file: UploadFile,
    *,
    cfg: Any = None,
) -> tuple[str, str, str]:
    """
    Validate, save under uploads/ with a safe UUID filename, and extract plain text
    (including automatic OCR for scanned PDFs, image-only DOCX/PPTX, and note photos).
    Returns: (relative_file_path, original_filename, extracted_text)
    """
    original_name = Path(file.filename or "").name
    if not original_name:
        raise HTTPException(status_code=400, detail="上传文件名不能为空")

    ext = Path(original_name).suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"不支持的文件格式 {ext}，支持 PDF、DOCX、PPTX、TXT/MD/代码文件及常见图片格式",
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

        extracted = await asyncio.to_thread(
            extract_file_text_sync,
            dest,
            ext,
            original_name=original_name,
            cfg=cfg,
        )

        if _raw_text_len(extracted) < 20:
            raise HTTPException(
                status_code=400,
                detail="未能从文件中识别出足够的有效文字（至少 20 字）。如果是手写字迹较浅或加密 PDF，请切换清晰版本，或改用「粘贴笔记正文」直接提炼。",
            )
    except Exception:
        dest.unlink(missing_ok=True)
        raise

    return f"uploads/{safe_name}", original_name, extracted
