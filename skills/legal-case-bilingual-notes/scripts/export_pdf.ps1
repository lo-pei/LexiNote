param(
    [Parameter(Mandatory=$true)][string]$Docx,
    [Parameter(Mandatory=$true)][string]$Pdf
)

$Docx = (Resolve-Path $Docx).Path
$Pdf = [System.IO.Path]::GetFullPath($Pdf)

$wps = New-Object -ComObject KWps.Application
$wps.Visible = $false
$wps.DisplayAlerts = 0
$doc = $wps.Documents.Open($Docx, $false, $true)
$doc.ExportAsFixedFormat($Pdf, 17)
$doc.Close(0)
$wps.Quit()

Write-Output "Exported: $Pdf"
