@echo off
setlocal disabledelayedexpansion

REM Portable zero-Docker, zero-WSL2 Windows CMD launcher for pxl-worker.exe.
REM Works even when PowerShell ExecutionPolicy is Restricted on lab PCs!
REM
REM Usage:
REM   run-usb.bat doctor
REM   run-usb.bat calibrate
REM   set PXL_WORKER_TOKEN=pxl_wrk_... && run-usb.bat join --arenas https://arena.psutacm.com --pool official --slots 2
REM   run-usb.bat   (auto-loads pxl-worker.env if present next to this file)

set "SCRIPT_DIR=%~dp0"

REM Load optional pxl-worker.env safely (delayed expansion stays disabled so '!' in tokens is preserved).
if exist "%SCRIPT_DIR%pxl-worker.env" (
  for /f "usebackq tokens=1* delims==" %%A in ("%SCRIPT_DIR%pxl-worker.env") do (
    call :load_env_pair "%%A" "%%B"
  )
)

REM Auto-detect portable USB toolchain folder and resolve relative PXL_TOOLCHAIN_DIR against SCRIPT_DIR.
if not defined PXL_TOOLCHAIN_DIR (
  if exist "%SCRIPT_DIR%toolchain" set "PXL_TOOLCHAIN_DIR=%SCRIPT_DIR%toolchain"
) else (
  if not "%PXL_TOOLCHAIN_DIR:~1,1%"==":" if not "%PXL_TOOLCHAIN_DIR:~0,2%"=="\\" (
    if exist "%SCRIPT_DIR%%PXL_TOOLCHAIN_DIR%" set "PXL_TOOLCHAIN_DIR=%SCRIPT_DIR%%PXL_TOOLCHAIN_DIR%"
  )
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

REM Stage into a size+timestamp keyed filename via atomic temp+move to avoid concurrent sharing violations.
for %%F in ("%SRC_BIN%") do set "SRC_KEY=%%~zF"
set "RUN_BIN=%RUN_DIR%\pxl-worker-%SRC_KEY%.exe"
if not exist "%RUN_BIN%" (
  call :stage_binary "%SRC_BIN%" "%RUN_DIR%" "%RUN_BIN%"
  if errorlevel 1 (
    echo [pxl-usb] Error: could not stage pxl-worker.exe into %RUN_DIR%.
    exit /b 1
  )
)

if not defined PXL_CAS_DIR set "PXL_CAS_DIR=%LOCAL_BASE%\pxl-cas"

if "%~1"=="" (
  if defined PXL_ARENAS if defined PXL_WORKER_TOKEN (
    echo [pxl-usb] Starting native Windows pxl-worker from pxl-worker.env (--isolation process^)...
    "%RUN_BIN%" join --isolation process
    exit /b %errorlevel%
  )
  echo [pxl-usb] No arguments or pxl-worker.env configured. Running doctor check...
  "%RUN_BIN%" doctor --cas-dir "%PXL_CAS_DIR%"
  exit /b %errorlevel%
)

if /i "%~1"=="join" (
  REM In CMD, `shift` does NOT shift %*. Collect %2..%N explicitly so duplicate `join` is never passed.
  set "JOIN_ARGS="
  shift
  goto :collect_join_args
)

"%RUN_BIN%" %*
exit /b %errorlevel%

:collect_join_args
if "%~1"=="" goto :run_join
set "JOIN_ARGS=%JOIN_ARGS% %1"
shift
goto :collect_join_args

:run_join
"%RUN_BIN%" join --isolation process%JOIN_ARGS%
exit /b %errorlevel%

:stage_binary
set "S_SRC=%~1"
set "S_DIR=%~2"
set "S_DST=%~3"
set "S_TMP=%S_DIR%\pxl-worker-%RANDOM%-%RANDOM%.tmp"
copy /y "%S_SRC%" "%S_TMP%" >nul
if errorlevel 1 exit /b 1
move /y "%S_TMP%" "%S_DST%" >nul 2>&1
if errorlevel 1 (
  del /f /q "%S_TMP%" >nul 2>&1
  if not exist "%S_DST%" exit /b 1
)
exit /b 0

:load_env_pair
set "K=%~1"
set "V=%~2"
if not defined K exit /b 0
if "%K:~0,1%"=="#" exit /b 0
if /i not "%K:~0,4%"=="PXL_" exit /b 0
if not defined V exit /b 0
REM Strip matching surrounding single quotes when length >= 2 (double quotes already stripped by %~2).
if not "%V:~1%"=="" (
  set "FIRST_CH=%V:~0,1%"
  set "LAST_CH=%V:~-1%"
  if [%FIRST_CH%]==['] if [%LAST_CH%]==['] set "V=%V:~1,-1%"
)
if not defined %K% set "%K%=%V%"
exit /b 0
