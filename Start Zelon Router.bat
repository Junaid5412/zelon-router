@echo off
title Zelon Router
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo Node.js 22 or newer is required.
  echo Download it from https://nodejs.org and run this file again.
  echo.
  pause
  exit /b 1
)

echo.
echo Starting Zelon Router at http://localhost:9099 ...
echo A browser tab will open in a moment. Keep this window open.
echo.

start "" powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 2; Start-Process 'http://localhost:9099'"
node server.js

echo.
echo The router has stopped.
pause
