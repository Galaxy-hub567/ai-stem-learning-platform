# -*- mode: python ; coding: utf-8 -*-
import os
from pathlib import Path

from PyInstaller.utils.hooks import collect_data_files

root = Path(SPECPATH).resolve().parent
frontend = Path(os.environ["ORRERY_WINDOWS_FRONTEND"])

analysis = Analysis(
    [str(root / "launch_orrery.py")],
    pathex=[str(root / "backend")],
    datas=[
        (str(frontend), "frontend/dist"),
        (str(root / "backend" / "skills"), "skills"),
        (str(root / "sample_data"), "sample_data"),
        *collect_data_files("rapidocr_onnxruntime", includes=["config.yaml", "models/*"]),
    ],
    hiddenimports=[
        "uvicorn.logging", "uvicorn.loops.auto", "uvicorn.protocols.http.auto",
        "uvicorn.protocols.websockets.auto", "uvicorn.lifespan.on",
        "sqlalchemy.dialects.sqlite.pysqlite", "tzdata",
    ],
    excludes=["pytest", "_pytest", "tkinter", "matplotlib", "pandas", "pymupdf.layout", "pymupdf_layout"],
)

# Retain RapidOCR's ONNX models. PyMuPDF's optional layout package is not used.
archive = PYZ(analysis.pure)
exe = EXE(
    archive, analysis.scripts, analysis.binaries, analysis.datas, [],
    name="Orrery", console=False, upx=False, icon=str(root / "Orrery.ico"),
    version=str(root / "desktop" / "windows-native" / "full-version.txt"),
)
