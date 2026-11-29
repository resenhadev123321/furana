@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo Rodando o diagnostico (pode levar ate 2 minutos)...
node diagnostico.js > diagnostico.txt 2>&1
type diagnostico.txt
echo.
echo O relatorio tambem foi salvo em diagnostico.txt
pause
