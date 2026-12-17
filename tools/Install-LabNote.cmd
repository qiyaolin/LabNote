@echo off
setlocal
title LabNote - Local Git Restore
set "installer=%~dp0LabNote\tools\restore_windows.py"
if not exist "%installer%" goto incomplete
where py.exe >nul 2>nul
if errorlevel 1 goto fallback
py -3 -I -B "%installer%"
goto finished
:fallback
where python.exe >nul 2>nul
if errorlevel 1 goto manual
python -I -B "%installer%"
goto finished
:finished
set "rc=%errorlevel%"
if not "%rc%"=="0" echo See START-HERE.txt for manual setup.
pause
exit /b %rc%
:incomplete
echo Extract the entire ZIP before starting. Use the launcher next to START-HERE.txt.
pause
exit /b 1
:manual
echo Python not found. Open the extracted LabNote folder directly. See START-HERE.txt.
pause
exit /b 1
