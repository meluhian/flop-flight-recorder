@echo off
setlocal
REM Local Windows launch script for FLOP Flight Recorder.
REM Does not modify any global system configuration, wallet, or existing project.

cd /d "%~dp0\.."

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js 22+ is required. Install from https://nodejs.org/ and retry.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [INFO] Installing pinned dependencies (npm ci)...
  call npm ci
  if errorlevel 1 exit /b 1
)

if not exist "dist\index.html" (
  echo [INFO] Building production bundle...
  call npm run build
  if errorlevel 1 exit /b 1
)

echo [INFO] Starting FLOP Flight Recorder on http://127.0.0.1:4173
echo [INFO] Press Ctrl+C to stop.
call npm run preview
