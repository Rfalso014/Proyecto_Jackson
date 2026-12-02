@echo off
rem Arranca el Asistente de Compras en modo producción y guarda el registro en app\logs\servidor.log
rem Lo usa la tarea programada creada por instalar-servicio.ps1 (también se puede ejecutar a mano).
cd /d "%~dp0.."
if not exist logs mkdir logs
set "NODE=node"
if exist "%~dp0node-ruta.txt" set /p NODE=<"%~dp0node-ruta.txt"
"%NODE%" "node_modules\tsx\dist\cli.mjs" "apps\server\src\index.ts" >> "logs\servidor.log" 2>&1
