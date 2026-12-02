# Respaldo de la base del Asistente de Compras (PostgreSQL 18).
# Uso:  powershell -File db\respaldo.ps1
# Pide la contraseña del usuario "asistente". El archivo queda en app\respaldos\.
$destino = Join-Path $PSScriptRoot "..\respaldos"
New-Item -ItemType Directory -Force $destino | Out-Null
$archivo = Join-Path $destino ("asistente_compras_{0}.dump" -f (Get-Date -Format "yyyy-MM-dd_HHmm"))
& "C:\Program Files\PostgreSQL\18\bin\pg_dump.exe" -U asistente -h localhost -p 5432 -F c -f $archivo asistente_compras
if ($LASTEXITCODE -eq 0) { "Respaldo guardado en $archivo" } else { "El respaldo falló" }
