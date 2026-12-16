@echo off
chcp 65001 >nul
setlocal
set "ROOT=%~dp0"
set "VENV_PY=%ROOT%backend\.venv\Scripts\python.exe"

if not exist "%VENV_PY%" (
  echo [!] 未找到后端虚拟环境 %VENV_PY%
  echo     请先在 backend 目录初始化 Python 虚拟环境并安装 requirements.txt。
  pause
  exit /b 1
)

if not exist "%ROOT%frontend\dist\index.html" (
  echo [*] 首次运行检测到缺少前端构建产物，正在自动构建...
  pushd "%ROOT%frontend"
  call npm run build
  if errorlevel 1 (
    popd
    echo [!] 前端构建失败，请检查 Node.js 环境。
    pause
    exit /b 1
  )
  popd
)

"%VENV_PY%" "%ROOT%launch_orrery.py"
if errorlevel 1 pause
