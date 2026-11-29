@echo off
cd /d "%~dp0"
echo Gerando o instalador da Furana. Pode levar alguns minutos...
call npm install
call npm run dist
if exist dist explorer dist
pause
