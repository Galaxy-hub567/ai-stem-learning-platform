@echo off
setlocal
chcp 65001 >nul
set "PYTHONUTF8=1"
set "PYTHONIOENCODING=utf-8"
set "ROOT=%~dp0"
set "VENV_PY=%ROOT%backend\.venv\Scripts\python.exe"

if not exist "%VENV_PY%" (
  echo [ERROR] Python virtualenv not found: %VENV_PY%
  echo         Please create backend\.venv and install requirements.txt first.
  pause
  exit /b 1
)

if not exist "%ROOT%frontend\dist\index.html" (
  echo [*] Building frontend production bundle for first run...
  pushd "%ROOT%frontend"
  call npm run build
  if errorlevel 1 (
    popd
    echo [ERROR] Frontend build failed. Please check Node.js environment.
    pause
    exit /b 1
  )
  popd
)

"%VENV_PY%" "%ROOT%launch_orrery.py"
if errorlevel 1 pause
