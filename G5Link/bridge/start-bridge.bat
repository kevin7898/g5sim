@echo off
title G5Link Bridge
rem Use a node.exe next to this script if there is one, else Node.js from PATH.
set "NODE=%~dp0node.exe"
if not exist "%NODE%" (
  where node >nul 2>nul
  if errorlevel 1 (
    echo Node.js is not installed. Get the LTS version from https://nodejs.org, or put node.exe in this folder, and run this again.
    pause
    exit /b 1
  )
  set "NODE=node"
)
"%NODE%" "%~dp0g5link-bridge.js" %*
pause
