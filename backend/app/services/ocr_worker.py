"""
Isolated short-lived subprocess OCR worker for Orrery (`python -m app.services.ocr_worker`).

Runs RapidOCR (PP-OCRv4 Chinese + English ONNX) in a dedicated child process so long-lived
Uvicorn API workers retain 0 MiB of resident ONNX Runtime memory on low-RAM cloud servers.
"""
from __future__ import annotations

import json
from pathlib import Path
import sys


def main() -> int:
    if len(sys.argv) < 2:
        print(json.dumps({"ok": False, "error": "missing image paths"}, ensure_ascii=False))
        return 2

    image_paths = [Path(p) for p in sys.argv[1:]]
    try:
        from rapidocr_onnxruntime import RapidOCR
    except Exception as exc:
        print(json.dumps({"ok": False, "error": f"rapidocr unavailable: {exc}"}, ensure_ascii=False))
        return 3

    try:
        engine = RapidOCR()
    except Exception as exc:
        print(json.dumps({"ok": False, "error": f"rapidocr init failed: {exc}"}, ensure_ascii=False))
        return 4

    pages: list[dict[str, object]] = []
    for idx, img_path in enumerate(image_paths, start=1):
        if not img_path.exists():
            pages.append({"page": idx, "text": ""})
            continue
        try:
            res, _ = engine(str(img_path))
            lines = [
                str(item[1]).strip()
                for item in (res or [])
                if isinstance(item, (list, tuple)) and len(item) >= 2 and str(item[1]).strip()
            ]
            pages.append({"page": idx, "text": "\n".join(lines).strip()})
        except Exception:
            pages.append({"page": idx, "text": ""})

    print(json.dumps({"ok": True, "pages": pages}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
