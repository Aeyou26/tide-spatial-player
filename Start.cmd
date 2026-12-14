@echo off
cd /d "%~dp0"
if exist "desktop\Tide-win32-x64\Tide.exe" (
  start "" "desktop\Tide-win32-x64\Tide.exe"
) else (
  npm start
)
