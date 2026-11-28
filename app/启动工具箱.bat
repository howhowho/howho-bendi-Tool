@echo off
title Local Office Toolbox - do not close this window
cd /d "%~dp0"
set "PORT=8765"
set "URL=http://127.0.0.1:%PORT%/"

netstat -ano | findstr "127.0.0.1:%PORT%" >nul 2>nul
if not errorlevel 1 (
  echo   A helper is already running on port %PORT%. Opening the tool...
  start %URL%
  timeout /t 2 /nobreak >nul
  exit /b 0
)

echo.
echo   ============================================
echo     Local Office Toolbox
echo   ============================================
echo.
echo   Starting local helper, the browser will open in a moment...
echo   Keep this window open while using the tool.
echo   Close this window to stop the tool.
echo.

set "NODE_EXE="
for %%P in (node.exe) do if not defined NODE_EXE if exist "%%~$PATH:P" set "NODE_EXE=%%~$PATH:P"
if not defined NODE_EXE if exist "%USERPROFILE%\.workbuddy-ai\binaries\node\versions\22.22.2-6\node.exe" set "NODE_EXE=%USERPROFILE%\.workbuddy-ai\binaries\node\versions\22.22.2-6\node.exe"

set "PY_EXE="
for %%P in (python.exe) do if not defined PY_EXE if exist "%%~$PATH:P" set "PY_EXE=%%~$PATH:P"
if not defined PY_EXE if exist "%USERPROFILE%\.workbuddy-ai\binaries\python\versions\3.13.12\python.exe" set "PY_EXE=%USERPROFILE%\.workbuddy-ai\binaries\python\versions\3.13.12\python.exe"

if defined NODE_EXE goto usenode
if defined PY_EXE goto usepy

echo   [ERROR] Neither Node.js nor Python was found on this computer.
echo.
echo   Option A: install Node.js (https://nodejs.org) and run this file again.
echo   Option B: open index.html directly - image and PDF merge/split still work,
echo             but "PDF to image" and "batch rename" will be unavailable.
echo.
pause
exit /b 1

:usenode
start "open-browser" /min cmd /c "timeout /t 3 /nobreak >nul && start %URL%"
"%NODE_EXE%" "%~dp0server.js" %PORT%
goto end

:usepy
start "open-browser" /min cmd /c "timeout /t 3 /nobreak >nul && start %URL%"
"%PY_EXE%" -m http.server %PORT% --bind 127.0.0.1 --directory "%~dp0."
goto end

:end
echo.
echo   The tool has stopped. You can close this window now.
pause
