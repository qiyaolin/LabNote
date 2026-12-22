@echo off
setlocal
title LabNote - Private Editor
py -3 -B "%~dp0..\scripts\private_editor.py" --port 0 --open
if errorlevel 1 pause
