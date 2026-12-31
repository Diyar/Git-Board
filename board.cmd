@echo off
rem Run, build, version and publish Git Board. Double-click for a menu, or type: board help
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 22.18 or newer is needed. Get it from https://nodejs.org
  pause
  exit /b 1
)
node "%~dp0scripts\board.mts" %*
