# Refreshes data\grades.js with past grades for the classes in data\classes.js.
# The grades are Ohio State public records (request 27-0272), prepared by Finder:
#   https://github.com/EnesYilmazcode/Finder   (MIT license, see LICENSE-Finder.txt)
# Only whole-class totals are saved. Nothing about any student is in them.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$raw = 'https://raw.githubusercontent.com/EnesYilmazcode/Finder/main/data'
$outFile = Join-Path $PSScriptRoot 'data\grades.js'

function Read-Remote([string]$path) {
  $r = Invoke-WebRequest -UseBasicParsing "$raw/$path" -TimeoutSec 60
  $r.RawContentStream.Position = 0
  return ((New-Object IO.StreamReader($r.RawContentStream, [Text.Encoding]::UTF8)).ReadToEnd() | ConvertFrom-Json)
}
function Get-NameKey([string]$name) { return (($name.ToLower() -replace '[^\p{L}\p{N}_\s]', '').Trim() -replace '\s+', ' ') }
function Get-Ends([string]$key) {
  $w = @($key.Split(' ') | Where-Object { $_ -notmatch '^(jr|sr|ii|iii|iv)$' })
  if ($w.Count -lt 2) { return '' }
  return "$($w[0]) $($w[-1])"
}
function Get-TermName([string]$code) {
  $season = @{ '2' = 'Spring'; '4' = 'Summer'; '8' = 'Autumn' }[$code.Substring(3)]
  return "$season 20$($code.Substring(1, 2))"
}

$text = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'data\classes.js'))
$classes = ($text.Trim() -replace '^window\.CLASSES\s*=\s*', '' -replace ';\s*$', '') | ConvertFrom-Json

# Teachers listed for each class, in any term
$want = @{}
foreach ($t in $classes.terms.PSObject.Properties) {
  foreach ($c in $t.Value.courses.PSObject.Properties) {
    if (-not $want.ContainsKey($c.Name)) { $want[$c.Name] = @{} }
    foreach ($s in $c.Value.sections) { foreach ($n in $s.teachers) { if ($n) { $want[$c.Name][$n] = $true } } }
  }
}

Write-Host 'Reading past grades from Finder...'
$index = Read-Remote 'grades.json'
$names = @{}
$ends = @{}
foreach ($key in $index.instructors.PSObject.Properties.Name) {
  $names[$key] = $true
  $e = Get-Ends $key
  if ($e) { if (-not $ends.ContainsKey($e)) { $ends[$e] = @() }; $ends[$e] += $key }
}

$out = [ordered]@{}
$pairs = 0
foreach ($group in ($want.Keys | Sort-Object | Group-Object { $_.Split(' ')[0] })) {
  try { $records = (Read-Remote "grades/$($group.Name).json").instructors }
  catch {
    # A missing subject just has no records. Anything else stops, so good data isn't replaced by half of it.
    if ($_.Exception.Response -and [int]$_.Exception.Response.StatusCode -eq 404) { continue }
    throw
  }
  $all = @{}
  foreach ($p in $records.PSObject.Properties) {
    foreach ($c in $p.Value.PSObject.Properties) {
      if (-not $want.ContainsKey($c.Name)) { continue }
      if (@($c.Value.counts).Count -ne 11) { throw "Finder's grade format changed at $($c.Name)." }
      if (-not $all.ContainsKey($c.Name)) { $all[$c.Name] = New-Object 'int[]' 11 }
      for ($i = 0; $i -lt 11; $i++) { $all[$c.Name][$i] += $c.Value.counts[$i] }
    }
  }
  foreach ($code in $group.Group) {
    if (-not $all.ContainsKey($code) -or ($all[$code] | Measure-Object -Sum).Sum -lt 10) { continue }
    $who = [ordered]@{}
    foreach ($n in ($want[$code].Keys | Sort-Object)) {
      # Match the full name, or first and last name when only one person at OSU has them.
      $key = Get-NameKey $n
      if (-not $names.ContainsKey($key)) {
        $e = Get-Ends $key
        $key = if ($e -and $ends.ContainsKey($e) -and $ends[$e].Count -eq 1) { $ends[$e][0] } else { '' }
      }
      $person = if ($key) { $records.PSObject.Properties[$key] }
      $row = if ($person) { $person.Value.PSObject.Properties[$code] }
      if (-not $row -or ($row.Value.counts | Measure-Object -Sum).Sum -lt 10) { continue }
      $who[$n] = [ordered]@{ counts = @($row.Value.counts); classes = $row.Value.sections; shared = $row.Value.coTaught }
      $pairs++
    }
    $out[$code] = [ordered]@{ all = @($all[$code] | ForEach-Object { $_ }); who = $who }
  }
}
if ($out.Count -lt 100) { throw 'Too few past grades came back, so your saved ones were left alone.' }

$result = [ordered]@{ from = (Get-TermName $index.firstTerm); to = (Get-TermName $index.lastTerm); courses = $out }
$json = $result | ConvertTo-Json -Depth 8 -Compress
$note = "// Ohio State public records (request 27-0272), prepared by Finder: https://github.com/EnesYilmazcode/Finder`n// Made by update-grades.ps1. Counts are in this order: A, A-, B+, B, B-, C+, C, C-, D+, D, E.`n"
[IO.File]::WriteAllText($outFile, "${note}window.PAST_GRADES = $json;`n", (New-Object Text.UTF8Encoding($false)))
Write-Host "Past grades saved for $($out.Count) classes and $pairs teacher matches."
