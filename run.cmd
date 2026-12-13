@echo off
setlocal
node "%~dp0scripts\dev.mjs" %*
exit /b %errorlevel%
