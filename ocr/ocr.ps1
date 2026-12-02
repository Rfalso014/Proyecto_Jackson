param([string]$Imagen, [string]$Idioma = "es-ES")
# Lee el texto de una imagen con el OCR que trae Windows (nada que instalar) y
# devuelve, en JSON, cada línea con sus palabras y la caja de cada una, en píxeles
# de la imagen.
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Globalization, ContentType = WindowsRuntime]
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
function Esperar($op, [Type]$tipo) {
    $t = $asTask.MakeGenericMethod($tipo).Invoke($null, @($op)); $t.Wait(-1) | Out-Null; $t.Result }
$archivo = Esperar ([Windows.Storage.StorageFile]::GetFileFromPathAsync($Imagen)) ([Windows.Storage.StorageFile])
$flujo = Esperar ($archivo.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
try {
    $dec = Esperar ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($flujo)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $bmp = Esperar ($dec.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $motor = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new($Idioma))
    if ($null -eq $motor) { $motor = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() }
    $res = Esperar ($motor.RecognizeAsync($bmp)) ([Windows.Media.Ocr.OcrResult])
    $lineas = foreach ($l in $res.Lines) {
        [pscustomobject]@{ texto = $l.Text; palabras = @($l.Words | ForEach-Object {
            [pscustomobject]@{ t = $_.Text; x = [int]$_.BoundingRect.X; y = [int]$_.BoundingRect.Y;
                               w = [int]$_.BoundingRect.Width; h = [int]$_.BoundingRect.Height } }) } }
    [Console]::OutputEncoding = [Text.Encoding]::UTF8
    ConvertTo-Json -InputObject @($lineas) -Depth 5 -Compress
} finally { $flujo.Dispose() }
