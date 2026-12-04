@echo off
setlocal
title Credit Fraud Review - Keep this window open
cd /d "%~dp0"
echo Starting Credit Fraud Review. Please keep this window open.
py -3.12 -u run_demo.py
if errorlevel 1 pause
