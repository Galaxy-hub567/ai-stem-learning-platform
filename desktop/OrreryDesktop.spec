# -*- mode: python ; coding: utf-8 -*-
from pathlib import Path

desktop_dir = Path(SPECPATH).resolve()
root_dir = desktop_dir.parent
backend_dir = root_dir / 'backend'
web_dist = root_dir / 'frontend' / 'dist'
icon_path = desktop_dir / 'src-tauri' / 'icons' / 'icon.ico'

a = Analysis(
    [str(desktop_dir / 'orrery_launcher.py')],
    pathex=[str(backend_dir)],
    binaries=[],
    datas=[(str(web_dist), 'web')],
    hiddenimports=['init_db'],
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[
        'pytest', '_pytest', 'py', 'paramiko', 'playwright',
        'tkinter', 'matplotlib', 'scipy', 'pandas', 'IPython', 'setuptools',
        'pip', 'wheel', 'pymupdf.layout', 'pymupdf_layout', 'onnxruntime',
    ],
    noarchive=False,
    optimize=0,
)

# Strip unused pymupdf ONNX layout models (~34 MB) collected by hook-pymupdf.py
a.datas = [
    entry for entry in a.datas
    if not entry[0].lower().endswith('.onnx')
]

pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    a.binaries,
    a.datas,
    [],
    name='OrreryDesktop',
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=True,
    upx_exclude=[],
    runtime_tmpdir=None,
    console=False,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
    icon=[str(icon_path)] if icon_path.exists() else None,
)
