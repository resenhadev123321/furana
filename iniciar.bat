@echo off
cd /d "%~dp0"
if not exist node_modules (
  echo Instalando dependencias. Isso so acontece na primeira vez...
  call npm install
)
call npm start
