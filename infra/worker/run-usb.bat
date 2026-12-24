@echo off
setlocal enabledelayedexpansion

REM Portable zero-Docker, zero-WSL2 Windows CMD launcher for pxl-worker.exe.
REM Works even when PowerShell ExecutionPolicy is Restricted on lab PCs!
REM
REM Usage:
REM   run-usb.bat doctor
REM   run-usb.bat calibrate
REM   set PXL_WORKER_TOKEN=pxl_wrk_... && run-usb.bat join --arenas https://arena.psutacm.com --pool official --slots 2
REM   run-usb.bat   (auto-loads pxl-worker.env if present next to this file)

set "SCRIPT_DIR=%~dp0"

REM Load optional pxl-worker.env next to this script without overwriting explicit env vars.
if exist "%SCRIPT_DIR%pxl-worker.env" (
  for /f "usebackq tokens=1* delims==" %%A in ("%SCRIPT_DIR%pxl-worker.env") do (
    set "K=%%A"
    set "V=%%B"
    if not "!K!"=="" if not "!K:~0,1!"=="#" (
      if /i "!K:~0,4!"=="PXL_" (
        if not defined !K! set "!K!=!V!"
      )
    )
  )
)

REM Auto-detect portable USB toolchain folder if present
if not defined PXL_TOOLCHAIN_DIR (
  if exist "%SCRIPT_DIR%toolchain" set "PXL_TOOLCHAIN_DIR=%SCRIPT_DIR%toolchain"
)

set "SRC_BIN="
if exist "%SCRIPT_DIR%pxl-worker-windows-amd64.exe" set "SRC_BIN=%SCRIPT_DIR%pxl-worker-windows-amd64.exe"
if not defined SRC_BIN if exist "%SCRIPT_DIR%bin\pxl-worker-windows-amd64.exe" set "SRC_BIN=%SCRIPT_DIR%bin\pxl-worker-windows-amd64.exe"
if not defined SRC_BIN if exist "%SCRIPT_DIR%pxl-worker.exe" set "SRC_BIN=%SCRIPT_DIR%pxl-worker.exe"

if not defined SRC_BIN (
  echo [pxl-usb] Error: pxl-worker-windows-amd64.exe not found next to run-usb.bat.
  echo Download pxl-worker-usb-kit.zip from GitHub Releases.
  exit /b 1
)

set "LOCAL_BASE=%LOCALAPPDATA%"
if not defined LOCAL_BASE set "LOCAL_BASE=%TEMP%"
set "RUN_DIR=%LOCAL_BASE%\pxl-worker-usb"
if not exist "%RUN_DIR%" mkdir "%RUN_DIR%" >nul 2>&1
copy /y "%SRC_BIN%" "%RUN_DIR%\pxl-worker.exe" >nul
if errorlevel 1 (
  echo [pxl-usb] Error: could not copy pxl-worker.exe to %RUN_DIR%.
  exit /b 1
)

if not defined PXL_CAS_DIR set "PXL_CAS_DIR=%LOCAL_BASE%\pxl-cas"

if "%~1"=="" (
  if defined PXL_ARENAS if defined PXL_WORKER_TOKEN (
    echo [pxl-usb] Starting native Windows pxl-worker from pxl-worker.env (--isolation process^)...
    "%RUN_DIR%\pxl-worker.exe" join --isolation process
    exit /b !errorlevel!
  )
  echo [pxl-usb] No arguments or pxl-worker.env configured. Running doctor check...
  "%RUN_DIR%\pxl-worker.exe" doctor --cas-dir "%PXL_CAS_DIR%"
  exit /b !errorlevel!
)

if /i "%~1"=="join" (
  shift
  "%RUN_DIR%\pxl-worker.exe" join --isolation process %*
  exit /b !errorlevel!
)

"%RUN_DIR%\pxl-worker.exe" %*
exit /b !errorlevel!
