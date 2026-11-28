@echo off
title G5Link Bridge (demo)
rem Use a node.exe next to this script if there is one, else Node.js from PATH.
set "NODE=%~dp0node.exe"
if not exist "%NODE%" set "NODE=node"
"%NODE%" "%~dp0g5link-bridge.js" --demo
pause
