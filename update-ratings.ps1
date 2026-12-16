# Refreshes data\ratings.js: which Rate My Professors page belongs to each teacher in data\classes.js.
# Matching uses the teacher list kept by Finder: https://github.com/EnesYilmazcode/Finder
# Only page numbers are saved. Scores and reviews are never copied.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$raw = 'https://raw.githubusercontent.com/EnesYilmazcode/Finder/main/data'
$outFile = Join-Path $PSScriptRoot 'data\ratings.js'

# Checked by hand on December 15, 2026, because the names differ or the page has no reviews yet.
$checked = @{
  'Ali Alilooee' = 2724468; 'Dave Ogle' = 2332985; 'Lin Chiu' = 2624647; 'Shaileshh Bojja Venkatakrishnan' = 2792587
  'Sara Kay Court' = 2733872; 'Simon Zhang' = 2325059
}

function Read-Remote([string]$path) {
  $r = Invoke-WebRequest -UseBasicParsing "$raw/$path" -TimeoutSec 90
  $r.RawContentStream.Position = 0
  return ((New-Object IO.StreamReader($r.RawContentStream, [Text.Encoding]::UTF8)).ReadToEnd() | ConvertFrom-Json)
}
# First and last name only, without middle names or endings like Jr.
function Get-Ends([string]$name) {
  $w = @((($name.ToLower() -replace "[.,'``’-]", '').Trim() -split '\s+') | Where-Object { $_ -notmatch '^(jr|sr|ii|iii|iv|v)$' })
  if ($w.Count -lt 2) { return $null }
  return @($w[0], $w[-1])
}
# "Tim" can be "Timothy", but two letters or a shared initial isn't enough.
function Test-First([string]$a, [string]$b) {
  if ($a -eq $b) { return $true }
  $short, $long = if ($a.Length -le $b.Length) { $a, $b } else { $b, $a }
  return ($short.Length -ge 3 -and $long.StartsWith($short))
}
# Did students rate this person for this class? They type names like "CSE2421", "CS 2421" or just "2421".
function Test-Course($codes, [string]$course) {
  $subject, $number = $course.Split(' ')
  $numbers = @($number, $number.Split('.')[0], ($number -replace '\.', '')) | Select-Object -Unique
  $mine = $false
  $bare = $false
  $other = $false
  foreach ($text in $codes) {
    if ($text -notmatch '^([A-Z]*)(\d+[A-Z]*)$') { continue }
    $s = $Matches[1]
    if ($numbers -notcontains $Matches[2]) { continue }
    if (-not $s) { $bare = $true }
    elseif ($s.Length -ge 2 -and ($subject.StartsWith($s) -or $s.StartsWith($subject))) { $mine = $true }
    else { $other = $true }
  }
  return ($mine -or ($bare -and -not $other))
}

$text = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'data\classes.js'))
$classes = ($text.Trim() -replace '^window\.CLASSES\s*=\s*', '' -replace ';\s*$', '') | ConvertFrom-Json
$teaches = @{}
foreach ($t in $classes.terms.PSObject.Properties) {
  foreach ($c in $t.Value.courses.PSObject.Properties) {
    foreach ($s in $c.Value.sections) {
      foreach ($n in $s.teachers) {
        if (-not $n) { continue }
        if (-not $teaches.ContainsKey($n)) { $teaches[$n] = @{} }
        $teaches[$n][$c.Name] = $true
      }
    }
  }
}

Write-Host 'Matching teachers to their Rate My Professors pages...'
$people = (Read-Remote 'ratings.json').professors
$rated = (Read-Remote 'ratings-courses.json').professors
if (@($people).Count -lt 1000) { throw 'Too few teachers came back, so your saved links were left alone.' }
$byLast = @{}
$byId = @{}
foreach ($p in $people) {
  $byId[[string]$p.legacyId] = $p
  $e = Get-Ends "$($p.firstName) $($p.lastName)"
  if (-not $e) { continue }
  if (-not $byLast.ContainsKey($e[1])) { $byLast[$e[1]] = New-Object Collections.ArrayList }
  [void]$byLast[$e[1]].Add([pscustomobject]@{ id = [string]$p.legacyId; first = $e[0]; department = [string]$p.department })
}
function Get-Codes([string]$id) {
  $row = $rated.PSObject.Properties[$id]
  if ($row) { return @($row.Value.PSObject.Properties.Name | ForEach-Object { $_.ToUpper() -replace '[^A-Z0-9]', '' }) }
  return @()
}

# First pass: pages where students rated a class this teacher has.
$found = @{}
$departments = @{}
$maybe = @{}
foreach ($name in $teaches.Keys) {
  if ($checked.ContainsKey($name)) {
    $id = [string]$checked[$name]
    $options = @([pscustomobject]@{ id = $id; first = ''; department = [string]$byId[$id].department })
  } else {
    $e = Get-Ends $name
    if (-not $e -or -not $byLast.ContainsKey($e[1])) { continue }
    $options = @($byLast[$e[1]] | Where-Object { $_.first -eq $e[0] })
    if ($options.Count -eq 0) { $options = @($byLast[$e[1]] | Where-Object { Test-First $_.first $e[0] }) }
    if ($options.Count -eq 0) { continue }
  }
  $hits = @()
  foreach ($o in $options) {
    $codes = Get-Codes $o.id
    $sure = @($teaches[$name].Keys | Where-Object { Test-Course $codes $_ } | Sort-Object)
    if ($sure.Count) { $hits += [pscustomobject]@{ page = $o; sure = $sure } }
  }
  if ($hits.Count -eq 1) {
    $found[$name] = @{ id = [int]$hits[0].page.id; sure = $hits[0].sure; department = $hits[0].page.department }
    foreach ($c in $hits[0].sure) {
      $s = $c.Split(' ')[0]
      if (-not $departments.ContainsKey($s)) { $departments[$s] = @{} }
      $departments[$s][$hits[0].page.department] += 1
    }
  } elseif ($hits.Count -eq 0 -and $options.Count -eq 1) { $maybe[$name] = $options[0] }
}

# Second pass: one person with that name, in a department that matches the subject.
$out = [ordered]@{}
$sureCount = 0
foreach ($name in ($teaches.Keys | Sort-Object)) {
  $subjects = @($teaches[$name].Keys | ForEach-Object { $_.Split(' ')[0] } | Sort-Object -Unique)
  $page = if ($found.ContainsKey($name)) { $found[$name] } elseif ($maybe.ContainsKey($name)) { @{ id = [int]$maybe[$name].id; sure = @(); department = $maybe[$name].department } }
  if (-not $page) { continue }
  $codes = Get-Codes ([string]$page.id)
  $likely = @($subjects | Where-Object {
      $s = $_
      $checked.ContainsKey($name) -or
      ($page.sure | Where-Object { $_.StartsWith("$s ") }) -or
      ($departments.ContainsKey($s) -and $departments[$s][$page.department] -ge 2) -or
      ($codes | Where-Object { $_ -match "^$s\d" })
    })
  if (-not $likely.Count) { continue }
  $out[$name] = [ordered]@{ id = $page.id; sure = @($page.sure); likely = $likely }
  if ($page.sure.Count) { $sureCount++ }
}
if ($out.Count -lt 100) { throw 'Too few teachers matched, so your saved links were left alone.' }

$json = $out | ConvertTo-Json -Depth 5 -Compress
$note = "// Page numbers for teachers on Rate My Professors. Made by update-ratings.ps1. Scores and reviews are never copied.`n// sure: classes students rated this teacher for. likely: subjects where the name and department match.`n"
[IO.File]::WriteAllText($outFile, "${note}window.RATINGS = $json;`n", (New-Object Text.UTF8Encoding($false)))
Write-Host "$($out.Count) of $($teaches.Count) teachers matched, $sureCount of them by a class they teach."
