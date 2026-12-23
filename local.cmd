@echo off
rem Doble clic para probar la app en este equipo con datos inventados (ver README).
title FinBot local
cd /d "%~dp0backend"
if not exist node_modules call npm install
call npm run local -- --abrir %*
pause
