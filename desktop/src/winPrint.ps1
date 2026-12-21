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
  $pen = New-Object System.Drawing.Pen([System.Drawing.Color]::Black, [float]1)
  $pen.DashStyle = [System.Drawing.Drawing2D.DashStyle]::Dash

  $is58 = ($job.paperWidth -eq "58mm")
  [float]$boundsW = [float]$e.MarginBounds.Width
  if ($boundsW -le 0 -or $boundsW -gt 320) {
    $boundsW = if ($is58) { [float]195 } else { [float]275 }
  }
  [float]$left = [float]$e.MarginBounds.Left
  if ($left -lt 2) { $left = [float]4 }
  [float]$startY = [float]$e.MarginBounds.Top
  if ($startY -lt 2) { $startY = [float]4 }

  $fontTitle = New-Object System.Drawing.Font("Consolas", [float]$(if ($is58) { 10 } else { 11 }), [System.Drawing.FontStyle]::Bold)
  $fontBold  = New-Object System.Drawing.Font("Consolas", [float]$(if ($is58) { 8 } else { 9 }), [System.Drawing.FontStyle]::Bold)
  $fontReg   = New-Object System.Drawing.Font("Consolas", [float]$(if ($is58) { 7.5 } else { 8.5 }), [System.Drawing.FontStyle]::Regular)
  $fontSmall = New-Object System.Drawing.Font("Consolas", [float]$(if ($is58) { 7 } else { 7.5 }), [System.Drawing.FontStyle]::Regular)

  $fmtCenter = New-Object System.Drawing.StringFormat
  $fmtCenter.Alignment = [System.Drawing.StringAlignment]::Center
  $fmtRight = New-Object System.Drawing.StringFormat
  $fmtRight.Alignment = [System.Drawing.StringAlignment]::Far
  $fmtLeft = New-Object System.Drawing.StringFormat
  $fmtLeft.Alignment = [System.Drawing.StringAlignment]::Near

  [float]$curY = $startY

  foreach ($block in $job.blocks) {
    $bType = [string]$block.type
    if ($bType -eq "center") {
      $txt = [string]$block.text
      if (-not [string]::IsNullOrWhiteSpace($txt)) {
        $f = if ($block.bold) { $fontTitle } else { $fontSmall }
        $sz = $g.MeasureString($txt, $f, [int]$boundsW, $fmtCenter)
        $rect = [System.Drawing.RectangleF]::new([float]$left, [float]$curY, [float]$boundsW, [float]($sz.Height + 6))
        $g.DrawString($txt, $f, $brush, $rect, $fmtCenter)
        $curY = [float]($curY + $sz.Height + 2)
      }
    } elseif ($bType -eq "line") {
      $txt = [string]$block.text
      if (-not [string]::IsNullOrWhiteSpace($txt)) {
        $f = if ($block.bold) { $fontBold } else { $fontReg }
        $sz = $g.MeasureString($txt, $f, [int]$boundsW, $fmtLeft)
        $rect = [System.Drawing.RectangleF]::new([float]$left, [float]$curY, [float]$boundsW, [float]($sz.Height + 6))
        $g.DrawString($txt, $f, $brush, $rect, $fmtLeft)
        $curY = [float]($curY + $sz.Height + 2)
      }
    } elseif ($bType -eq "pair") {
      $lText = [string]$block.left
      $rText = [string]$block.right
      $f = if ($block.bold) { $fontBold } else { $fontReg }
      $szR = $g.MeasureString($rText, $f)
      [float]$lWidth = [float][Math]::Max(40.0, [double]($boundsW - $szR.Width - 6))
      $szL = $g.MeasureString($lText, $f, [int]$lWidth, $fmtLeft)
      [float]$rowH = [float][Math]::Max([double]$szL.Height, [double]$szR.Height)
      $rectL = [System.Drawing.RectangleF]::new([float]$left, [float]$curY, [float]$lWidth, [float]($rowH + 6))
      $rectR = [System.Drawing.RectangleF]::new([float]$left, [float]$curY, [float]$boundsW, [float]($rowH + 6))
      $g.DrawString($lText, $f, $brush, $rectL, $fmtLeft)
      $g.DrawString($rText, $f, $brush, $rectR, $fmtRight)
      $curY = [float]($curY + $rowH + 3)
    } elseif ($bType -eq "text") {
      $txt = [string]$block.text
      if (-not [string]::IsNullOrWhiteSpace($txt)) {
        $f = if ($block.size -eq "double") { $fontTitle } elseif ($block.bold) { $fontBold } else { $fontReg }
        $fmt = if ($block.align -eq "center") { $fmtCenter } elseif ($block.align -eq "right") { $fmtRight } else { $fmtLeft }
        $sz = $g.MeasureString($txt, $f, [int]$boundsW, $fmt)
        $rect = [System.Drawing.RectangleF]::new([float]$left, [float]$curY, [float]$boundsW, [float]($sz.Height + 6))
        $g.DrawString($txt, $f, $brush, $rect, $fmt)
        $curY = [float]($curY + $sz.Height + 2)
      }
    } elseif ($bType -eq "row") {
      $cols = @($block.cols)
      $f = if ($block.bold) { $fontBold } else { $fontReg }
      if ($cols.Count -eq 2) {
        $lText = [string]$cols[0]
        $rText = [string]$cols[1]
        $szR = $g.MeasureString($rText, $f)
        [float]$lWidth = [float][Math]::Max(40.0, [double]($boundsW - $szR.Width - 6))
        $szL = $g.MeasureString($lText, $f, [int]$lWidth, $fmtLeft)
        [float]$rowH = [float][Math]::Max([double]$szL.Height, [double]$szR.Height)
        $rectL = [System.Drawing.RectangleF]::new([float]$left, [float]$curY, [float]$lWidth, [float]($rowH + 6))
        $rectR = [System.Drawing.RectangleF]::new([float]$left, [float]$curY, [float]$boundsW, [float]($rowH + 6))
        $g.DrawString($lText, $f, $brush, $rectL, $fmtLeft)
        $g.DrawString($rText, $f, $brush, $rectR, $fmtRight)
        $curY = [float]($curY + $rowH + 3)
      } elseif ($cols.Count -eq 3) {
        [float]$w0 = [float]($boundsW * 0.44)
        [float]$w1 = [float]($boundsW * 0.26)
        [float]$w2 = [float]($boundsW - $w0 - $w1)
        $sz0 = $g.MeasureString([string]$cols[0], $f, [int]$w0, $fmtLeft)
        [float]$rowH = [float][Math]::Max([double]$sz0.Height, 12.0)
        $g.DrawString([string]$cols[0], $f, $brush, [System.Drawing.RectangleF]::new([float]$left, [float]$curY, $w0, [float]($rowH + 4)), $fmtLeft)
        $g.DrawString([string]$cols[1], $f, $brush, [System.Drawing.RectangleF]::new([float]($left + $w0), [float]$curY, $w1, [float]($rowH + 4)), $fmtRight)
        $g.DrawString([string]$cols[2], $f, $brush, [System.Drawing.RectangleF]::new([float]($left + $w0 + $w1), [float]$curY, $w2, [float]($rowH + 4)), $fmtRight)
        $curY = [float]($curY + $rowH + 3)
      }
    } elseif ($bType -eq "qr") {
      $qrTxt = "[UPI QR] " + [string]$block.payload
      $sz = $g.MeasureString($qrTxt, $fontSmall, [int]$boundsW, $fmtCenter)
      $rect = [System.Drawing.RectangleF]::new([float]$left, [float]$curY, [float]$boundsW, [float]($sz.Height + 6))
      $g.DrawString($qrTxt, $fontSmall, $brush, $rect, $fmtCenter)
      $curY = [float]($curY + $sz.Height + 3)
    } elseif ($bType -eq "feed") {
      $curY = [float]($curY + 8)
    } elseif ($bType -eq "divider") {
      $curY = [float]($curY + 3)
      $g.DrawLine($pen, [float]$left, [float]$curY, [float]($left + $boundsW), [float]$curY)
      $curY = [float]($curY + 5)
    }
  }

  $curY = [float]($curY + 18)
  $g.DrawString(".", $fontSmall, $brush, [float]$left, [float]$curY)
  $e.HasMorePages = $false
})

$doc.Print()
$doc.Dispose()
