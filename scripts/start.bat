@echo off
chcp 65001 >nul
cd /d "%~dp0\.."
if exist "%CD%\studio.env" (
  for /f "usebackq eol=# tokens=1,* delims==" %%A in ("%CD%\studio.env") do (
    if not "%%A"=="" set "%%A=%%B"
  )
)
if not defined YOYO_RUNTIME_DIR set "YOYO_RUNTIME_DIR=%CD%\runtime"
set "PY=%YOYO_RUNTIME_DIR%\python\python.exe"
if not exist "%PY%" set "PY=%YOYO_RUNTIME_DIR%\rvc-venv\Scripts\python.exe"
if not exist "%PY%" set "PY=python"
"%PY%" "%CD%\app\rvc_studio.py" %*
if errorlevel 1 (
  echo.
  echo [ERROR] Failed to start YoYo RVC Cover Studio. Check runtime\python or run the desktop launcher.
  pause
)
