param([string]$Pdf, [string]$Salida, [int]$Ancho = 1800, [int]$Maximo = 150)
# Dibuja cada página de un PDF como imagen (PNG) con la herramienta que trae Windows
# (Windows.Data.Pdf, nada que instalar): <Salida>-1.png, <Salida>-2.png…
# Escribe en JSON cuántas páginas tiene, o por qué no se pudo abrir.
$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [Text.Encoding]::UTF8
function Decir($o) { ConvertTo-Json -InputObject $o -Compress }
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Data.Pdf.PdfDocument, Windows.Data.Pdf, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime]
$metodos = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 }
$conValor = ($metodos | Where-Object { $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
$sinValor = ($metodos | Where-Object { -not $_.IsGenericMethod -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction' })[0]
function Esperar($op, [Type]$tipo) {
    $t = $conValor.MakeGenericMethod($tipo).Invoke($null, @($op)); $t.Wait(-1) | Out-Null; $t.Result }
try {
    $ruta = (Get-Item -LiteralPath $Pdf).FullName
    $archivo = Esperar ([Windows.Storage.StorageFile]::GetFileFromPathAsync($ruta)) ([Windows.Storage.StorageFile])
    $doc = Esperar ([Windows.Data.Pdf.PdfDocument]::LoadFromFileAsync($archivo)) ([Windows.Data.Pdf.PdfDocument])
} catch {
    # 0x8007052B: el PDF pide contraseña
    $e = $_.Exception; while ($e.InnerException) { $e = $e.InnerException }
    $clave = $e.HResult -eq 0x8007052B
    Decir @{ error = $(if ($clave) { "El PDF tiene contraseña: pídeselo al suplidor sin contraseña." } else { "No se pudo abrir el PDF: puede estar dañado o incompleto." }) }
    exit 1
}
if ($doc.PageCount -gt $Maximo) { Decir @{ error = "El PDF tiene $($doc.PageCount) páginas; el máximo es $Maximo." }; exit 1 }
for ($i = 0; $i -lt $doc.PageCount; $i++) {
    $pagina = $doc.GetPage($i)
    $flujo = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
    $op = New-Object Windows.Data.Pdf.PdfPageRenderOptions
    $op.DestinationWidth = $Ancho
    $sinValor.Invoke($null, @($pagina.RenderToStreamAsync($flujo, $op))).Wait(-1) | Out-Null
    $lee = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($flujo.GetInputStreamAt(0))
    $escribe = [IO.File]::Create("$Salida-$($i + 1).png")
    try { $lee.CopyTo($escribe) } finally { $escribe.Close(); $lee.Dispose(); $flujo.Dispose(); $pagina.Dispose() }
}
Decir @{ paginas = $doc.PageCount }
