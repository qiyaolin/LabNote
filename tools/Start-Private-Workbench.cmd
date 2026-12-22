@echo off
setlocal
title LabNote - Private Experiment Workbench
py -3 -B "%~dp0..\scripts\planner_private.py" --port 0 --open
if errorlevel 1 pause
