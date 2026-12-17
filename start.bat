@echo off
rem Double-click to start TeamForge: dev MySQL (3307) + backend (5000) + frontend (5173), then opens the website.
rem Run scripts\setup.ps1 once first (installs packages, creates backend\.env).
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start.ps1"
if errorlevel 1 (
  echo.
  echo Start failed - see the message above.
  pause
)
