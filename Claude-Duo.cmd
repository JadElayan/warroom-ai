@echo off
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -STA -File "%~dp0scripts\claude-duo.ps1"
if errorlevel 1 pause
