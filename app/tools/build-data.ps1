# Regenerates app/data/series.js and "video N/questions video N.txt" from app/data/series.json
# Usage:  powershell -ExecutionPolicy Bypass -File app\tools\build-data.ps1
$ErrorActionPreference = 'Stop'
$appDir  = Split-Path $PSScriptRoot -Parent
$rootDir = Split-Path $appDir -Parent
$jsonPath = Join-Path $appDir 'data\series.json'
$raw = [IO.File]::ReadAllText($jsonPath, [Text.Encoding]::UTF8)
$data = $raw | ConvertFrom-Json
$utf8 = New-Object Text.UTF8Encoding $false

# 1) JS wrapper so index.html works when opened directly (file://)
[IO.File]::WriteAllText((Join-Path $appDir 'data\series.js'), "// AUTO-GENERATED from series.json by tools/build-data.ps1 - do not edit by hand`nwindow.PERMIS_DATA = $raw;`n", $utf8)

# 2) Human-readable text file per series
$i = 0
foreach ($s in $data.series) {
  $i++
  $sb = New-Object Text.StringBuilder
  [void]$sb.AppendLine($s.title)
  [void]$sb.AppendLine("Video: $($s.source.url)")
  [void]$sb.AppendLine("Nombre de questions: $($s.questions.Count)")
  [void]$sb.AppendLine('=' * 60)
  foreach ($q in $s.questions) {
    [void]$sb.AppendLine('')
    [void]$sb.AppendLine("السؤال $($q.id)   |   الدقيقة $($q.time)   |   https://youtu.be/$($s.source.videoId)?t=$($q.timeSec)")
    [void]$sb.AppendLine("Image: images/" + (Split-Path $q.image -Leaf))
    [void]$sb.AppendLine("السؤال: $($q.question)")
    foreach ($a in $q.answers) { [void]$sb.AppendLine("   $($a.n)) $($a.text)") }
    [void]$sb.AppendLine("الجواب الصحيح: " + (($q.correct | ForEach-Object { $_ }) -join ' - '))
    [void]$sb.AppendLine("الشرح: $($q.explanation)")
    [void]$sb.AppendLine('-' * 60)
  }
  $dir = Join-Path $rootDir "video $i"
  New-Item -ItemType Directory -Force $dir | Out-Null
  [IO.File]::WriteAllText((Join-Path $dir "questions video $i.txt"), $sb.ToString(), (New-Object Text.UTF8Encoding $true))
  "wrote video $i : $($s.questions.Count) questions"
}
