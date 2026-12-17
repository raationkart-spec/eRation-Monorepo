param(
  [Parameter(Mandatory=$true)][string]$JsonPath,
  [Parameter(Mandatory=$true)][string]$PrinterName
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing

$raw = Get-Content -Raw -Encoding UTF8 -Path $JsonPath
$job = $raw | ConvertFrom-Json

$doc = New-Object System.Drawing.Printing.PrintDocument
$doc.PrinterSettings.PrinterName = $PrinterName
if (-not $doc.PrinterSettings.IsValid) {
  throw "Printer '$PrinterName' is not installed or invalid in Windows."
}

$doc.DocumentName = if ($job.orderNumber) { "Semart - $($job.orderNumber)" } else { "Semart Receipt" }
$doc.PrintController = New-Object System.Drawing.Printing.StandardPrintController
$doc.DefaultPageSettings.Margins = New-Object System.Drawing.Printing.Margins(4, 4, 4, 16)

$doc.add_PrintPage({
  param($sender, $e)
  $g = $e.Graphics
  $brush = [System.Drawing.Brushes]::Black
  $pen = New-Object System.Drawing.Pen([System.Drawing.Color]::Black, 1)
  $pen.DashStyle = [System.Drawing.Drawing2D.DashStyle]::Dash

  $is58 = ($job.paperWidth -eq "58mm")
  $boundsW = $e.MarginBounds.Width
  if ($boundsW -le 0 -or $boundsW -gt 320) {
    $boundsW = if ($is58) { 195 } else { 275 }
  }
  $left = [float]$e.MarginBounds.Left
  if ($left -lt 2) { $left = 4 }
  $y = [float]$e.MarginBounds.Top
  if ($y -lt 2) { $y = 4 }

  $fontTitle = New-Object System.Drawing.Font("Consolas", $(if ($is58) { 10 } else { 11 }), [System.Drawing.FontStyle]::Bold)
  $fontBold  = New-Object System.Drawing.Font("Consolas", $(if ($is58) { 8 } else { 9 }), [System.Drawing.FontStyle]::Bold)
  $fontReg   = New-Object System.Drawing.Font("Consolas", $(if ($is58) { 7.5 } else { 8.5 }), [System.Drawing.FontStyle]::Regular)
  $fontSmall = New-Object System.Drawing.Font("Consolas", $(if ($is58) { 7 } else { 7.5 }), [System.Drawing.FontStyle]::Regular)

  $fmtCenter = New-Object System.Drawing.StringFormat
  $fmtCenter.Alignment = [System.Drawing.StringAlignment]::Center
  $fmtRight = New-Object System.Drawing.StringFormat
  $fmtRight.Alignment = [System.Drawing.StringAlignment]::Far
  $fmtLeft = New-Object System.Drawing.StringFormat
  $fmtLeft.Alignment = [System.Drawing.StringAlignment]::Near

  function Draw-Centered([string]$text, $font) {
    if ([string]::IsNullOrWhiteSpace($text)) { return }
    $rect = New-Object System.Drawing.RectangleF($left, $script:y, $boundsW, 100)
    $sz = $g.MeasureString($text, $font, [int]$boundsW, $fmtCenter)
    $g.DrawString($text, $font, $brush, $rect, $fmtCenter)
    $script:y += $sz.Height + 1
  }

  function Draw-Line([string]$text, $font) {
    if ([string]::IsNullOrWhiteSpace($text)) { return }
    $rect = New-Object System.Drawing.RectangleF($left, $script:y, $boundsW, 100)
    $sz = $g.MeasureString($text, $font, [int]$boundsW, $fmtLeft)
    $g.DrawString($text, $font, $brush, $rect, $fmtLeft)
    $script:y += $sz.Height + 1
  }

  function Draw-Pair([string]$lText, [string]$rText, $font) {
    $szR = $g.MeasureString($rText, $font)
    $lWidth = [Math]::Max(40, $boundsW - $szR.Width - 4)
    $szL = $g.MeasureString($lText, $font, [int]$lWidth, $fmtLeft)
    $rowH = [Math]::Max($szL.Height, $szR.Height)
    $rectL = New-Object System.Drawing.RectangleF($left, $script:y, $lWidth, $rowH + 4)
    $rectR = New-Object System.Drawing.RectangleF($left, $script:y, $boundsW, $rowH + 4)
    $g.DrawString($lText, $font, $brush, $rectL, $fmtLeft)
    $g.DrawString($rText, $font, $brush, $rectR, $fmtRight)
    $script:y += $rowH + 2
  }

  function Draw-Divider() {
    $script:y += 3
    $g.DrawLine($pen, $left, $script:y, ($left + $boundsW), $script:y)
    $script:y += 5
  }

  $script:y = $y
  foreach ($block in $job.blocks) {
    switch ($block.type) {
      "center"  { Draw-Centered $block.text $(if ($block.bold) { $fontTitle } else { $fontSmall }) }
      "line"    { Draw-Line $block.text $(if ($block.bold) { $fontBold } else { $fontReg }) }
      "pair"    { Draw-Pair $block.left $block.right $(if ($block.bold) { $fontBold } else { $fontReg }) }
      "divider" { Draw-Divider }
    }
  }

  $script:y += 18
  $g.DrawString(".", $fontSmall, $brush, $left, $script:y)
  $e.HasMorePages = $false
})

$doc.Print()
$doc.Dispose()
