@echo off
setlocal
title LabNote - Planner Demo
py -3 -B "%~dp0..\scripts\planner_demo.py" --open
if errorlevel 1 pause
