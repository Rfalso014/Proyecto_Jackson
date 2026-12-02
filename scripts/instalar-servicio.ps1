# Instala el Asistente de Compras para que arranque solo al encender la PC (tarea programada de Windows)
# y abre el puerto 5180 en el firewall SOLO para redes privadas o de dominio (la red de la oficina).
# Ejecutar en PowerShell COMO ADMINISTRADOR:
#   powershell -ExecutionPolicy Bypass -File scripts\instalar-servicio.ps1
# Para quitarlo:  powershell -ExecutionPolicy Bypass -File scripts\instalar-servicio.ps1 -Quitar
param([switch]$Quitar, [int]$Puerto = 5180)
$ErrorActionPreference = 'Stop'
$tarea = 'Asistente de Compras Baldera'
$regla = 'Asistente de Compras (puerto ' + $Puerto + ')'

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { Write-Host 'Abre PowerShell como administrador y vuelve a ejecutar este script.'; exit 1 }

if ($Quitar) {
  Unregister-ScheduledTask -TaskName $tarea -Confirm:$false -ErrorAction SilentlyContinue
  Get-NetFirewallRule -DisplayName $regla -ErrorAction SilentlyContinue | Remove-NetFirewallRule
  Write-Host 'Quitado: la app ya no arranca sola y el puerto quedó cerrado.'
  exit 0
}

$app = Resolve-Path (Join-Path $PSScriptRoot '..')
if (-not (Test-Path (Join-Path $app '.env'))) { Write-Host 'Falta app\.env (DATABASE_URL). Mira el README antes de instalar.'; exit 1 }
if (-not (Test-Path (Join-Path $app 'apps\web\dist\index.html'))) { Write-Host 'Primero compila la web:  npm run build'; exit 1 }

# La tarea corre como SYSTEM, que puede no tener Node en su PATH: se guarda la ruta exacta.
$node = (Get-Command node -ErrorAction Stop).Source
Set-Content -Path (Join-Path $app 'scripts\node-ruta.txt') -Value $node -Encoding ascii -NoNewline

$accion = New-ScheduledTaskAction -Execute (Join-Path $app 'scripts\iniciar.cmd') -WorkingDirectory $app
$inicio = New-ScheduledTaskTrigger -AtStartup
$ajustes = New-ScheduledTaskSettingsSet -RestartCount 5 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -StartWhenAvailable
# Corre como la cuenta del sistema: arranca aunque nadie haya iniciado sesión. No guarda contraseñas.
$quien = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Limited
Register-ScheduledTask -TaskName $tarea -Action $accion -Trigger $inicio -Settings $ajustes -Principal $quien -Description 'Asistente de Compras y Traslados (Baldera)' -Force | Out-Null

if (-not (Get-NetFirewallRule -DisplayName $regla -ErrorAction SilentlyContinue)) {
  New-NetFirewallRule -DisplayName $regla -Direction Inbound -Protocol TCP -LocalPort $Puerto -Action Allow -Profile Private,Domain | Out-Null
}
Start-ScheduledTask -TaskName $tarea
Write-Host "Instalado. La app arranca sola al encender la PC."
Write-Host "Desde esta PC: http://localhost:$Puerto  · Desde la red: http://$env:COMPUTERNAME`:$Puerto"
Write-Host "Registro: $app\logs\servidor.log"
