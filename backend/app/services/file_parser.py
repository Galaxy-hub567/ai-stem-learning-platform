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


def _extract_pdf_text(raw: bytes) -> str:
    try:
        reader = PdfReader(io.BytesIO(raw))
        pages = [(p.extract_text() or "").strip() for p in reader.pages]
        text = "\n\n".join(p for p in pages if p)
        return text.strip()
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"PDF 解析失败（可能已加密或损坏）：{exc}",
        ) from exc


def _extract_docx_text(raw: bytes) -> str:
    try:
        with zipfile.ZipFile(io.BytesIO(raw)) as zf:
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

    raw = await file.read()
    max_bytes = settings.max_upload_mb * 1024 * 1024
    if not raw:
        raise HTTPException(status_code=400, detail="上传文件内容为空")
    if len(raw) > max_bytes:
        raise HTTPException(
            status_code=400,
            detail=f"文件体积超过限制（最大 {settings.max_upload_mb} MB）",
        )

    if ext in {".txt", ".md"}:
        extracted = _decode_text_bytes(raw).strip()
    elif ext == ".pdf":
        extracted = _extract_pdf_text(raw)
    else:
        extracted = _extract_docx_text(raw)

    if len(extracted) < 20:
        raise HTTPException(
            status_code=400,
            detail="未能从文件中提取到足够的有效文本（至少 20 字，扫描版图片 PDF 暂不支持直接提取）",
        )

    upload_dir = settings.upload_path
    upload_dir.mkdir(parents=True, exist_ok=True)
    safe_name = f"{uuid.uuid4().hex}{ext}"
    dest = upload_dir / safe_name
    dest.write_bytes(raw)

    return f"uploads/{safe_name}", original_name, extracted
