# Prepara el servidor de rutas propio (OSRM). Se ejecuta UNA vez (y cuando se quiera actualizar el mapa).
# Requisitos: Docker Desktop abierto. Descarga ~89 MB (mapa de Haití + RD de Geofabrik, OpenStreetMap).
# Uso:  powershell -ExecutionPolicy Bypass -File osrm\preparar-osrm.ps1
$ErrorActionPreference = 'Stop'
$datos = Join-Path $PSScriptRoot 'datos'
New-Item -ItemType Directory -Force $datos | Out-Null
$pbf = Join-Path $datos 'haiti-and-domrep-latest.osm.pbf'

docker info *> $null
if ($LASTEXITCODE -ne 0) { Write-Host 'Docker no está corriendo. Abre Docker Desktop y vuelve a ejecutar este script.'; exit 1 }

Write-Host '1/4 Descargando el mapa de OpenStreetMap (~89 MB)...'
Invoke-WebRequest -Uri 'https://download.geofabrik.de/central-america/haiti-and-domrep-latest.osm.pbf' -OutFile $pbf -UseBasicParsing

$img = 'osrm/osrm-backend:latest'
Write-Host '2/4 Extrayendo calles para carro (osrm-extract)...'
docker run --rm -t -v "${datos}:/data" $img osrm-extract -p /opt/car.lua /data/haiti-and-domrep-latest.osm.pbf
if ($LASTEXITCODE -ne 0) { throw 'osrm-extract falló' }
Write-Host '3/4 Particionando (osrm-partition)...'
docker run --rm -t -v "${datos}:/data" $img osrm-partition /data/haiti-and-domrep-latest.osrm
if ($LASTEXITCODE -ne 0) { throw 'osrm-partition falló' }
Write-Host '4/4 Personalizando (osrm-customize)...'
docker run --rm -t -v "${datos}:/data" $img osrm-customize /data/haiti-and-domrep-latest.osrm
if ($LASTEXITCODE -ne 0) { throw 'osrm-customize falló' }

Write-Host ''
Write-Host 'Listo. Ahora:'
Write-Host '  docker compose -f osrm\docker-compose.yml up -d'
Write-Host '  Agrega a app\.env:   OSRM_URL=http://localhost:5000'
Write-Host '  Recalcula las rutas: npm run -w @baldera/server rutas -- --todas'
