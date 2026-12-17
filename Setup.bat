@echo off
title Icebirb's Chat Mascots - 1-Click Setup
echo ========================================================
echo   Icebirb's Chat Mascots - 1-Click Setup ^& Installer
echo ========================================================
echo.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\setup.ps1"
if %ERRORLEVEL% NEQ 0 (
  echo.
  echo Setup encountered an issue. Please review the message above.
  pause
  exit /b %ERRORLEVEL%
)
echo.
echo Setup complete! Icebirb's Chat Mascots is now running in your System Tray.
timeout /t 2 >nul
