@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0update-classes.ps1"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0update-grades.ps1"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0update-ratings.ps1"
echo.
pause
