# Refreshes data\classes.js with upcoming OSU classes and seat counts.
# Uses two public OSU sources and sends nothing personal:
#   content.osu.edu          - classes, times, instructors (the data behind classes.osu.edu)
#   www.asc.ohio-state.edu   - daily schedule with seats for each section
param([string[]]$Term)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$api = 'https://content.osu.edu/v2/classes'
$seatBase = 'https://www.asc.ohio-state.edu/barrett.3/schedule'
$outFile = Join-Path $root 'data\classes.js'

$text = [IO.File]::ReadAllText((Join-Path $root 'data\requirements.js'))
$req = ($text.Trim() -replace '^window\.REQUIREMENTS\s*=\s*', '' -replace ';\s*$', '') | ConvertFrom-Json

function Read-Json([string]$url) {
  for ($try = 1; $try -le 3; $try++) {
    try {
      # Decode as UTF-8 ourselves; PowerShell 5.1 guesses wrong for accented names.
      $r = Invoke-WebRequest -UseBasicParsing $url -Headers @{ Accept = 'application/json' } -TimeoutSec 40
      $r.RawContentStream.Position = 0
      $reader = New-Object IO.StreamReader($r.RawContentStream, [Text.Encoding]::UTF8)
      return ($reader.ReadToEnd() | ConvertFrom-Json)
    } catch {
      if ($try -eq 3) { throw }
      Start-Sleep -Seconds (2 * $try)
    }
  }
}

function Read-Search([string]$query, [string]$termCode) {
  $found = @()
  $page = 1
  do {
    $d = (Read-Json "$api/search?$query&campus=col&term=$termCode&p=$page&sort=catalogNumber").data
    $found += @($d.courses)
    $page++
  } while ($page -le $d.totalPages)
  return , $found
}

function Read-Seats([string]$subject, [string]$termCode) {
  $seats = @{}
  $updated = $null
  try {
    $t = (Invoke-WebRequest -UseBasicParsing "$seatBase/$subject/$termCode.txt" -TimeoutSec 40).Content
  } catch {
    Write-Host "  No seat list for $subject"
    return @{ seats = $seats; updated = $null }
  }
  if ($t -match 'updated:\s*(\S+)') { $updated = $Matches[1] }
  # OSU puts a blank line between groups of sections that go together. When a group has
  # one lecture and no other pairing is given, its labs and recitations belong to it.
  $lectures = @()
  $extras = @()
  foreach ($line in (@($t -split "`r?`n") + '')) {
    if (-not $line.Trim()) {
      if ($lectures.Count -eq 1) { foreach ($id in $extras) { $seats[$id].auto = @($lectures[0]) } }
      $lectures = @()
      $extras = @()
      continue
    }
    if ($line -match '^\s*[A-Z]+\s+\S+\s+(?:\(?[A-Z]{3}\)?\s+)?(?<id>\d{4,5})\s+(?<kind>[A-Z])\b\s*(?<auto>\([\s\d]+\))?.*?\s(?<taken>\d+)/\s*(?<limit>\d+)\s*(?:\+\s*(?<wait>\d+))?') {
      $m = $Matches
      $wait = 0
      if ($m['wait']) { $wait = [int]$m['wait'] }
      $auto = @()
      if ($m['auto']) { $auto = @([regex]::Matches($m['auto'], '\d+') | ForEach-Object { $_.Value }) }
      $seats[$m['id']] = @{ taken = [int]$m['taken']; limit = [int]$m['limit']; wait = $wait; auto = $auto }
      if ($m['kind'] -eq 'L') { $lectures += $m['id'] }
      elseif (@('B', 'R') -contains $m['kind'] -and $auto.Count -eq 0) { $extras += $m['id'] }
    }
  }
  return @{ seats = $seats; updated = $updated }
}

function New-Section($x, $seat) {
  $meet = @()
  $who = @()
  foreach ($m in @($x.meetings)) {
    $days = ''
    foreach ($pair in @(@('monday', 'M'), @('tuesday', 'T'), @('wednesday', 'W'), @('thursday', 'R'), @('friday', 'F'), @('saturday', 'S'), @('sunday', 'U'))) {
      if ($m.($pair[0])) { $days += $pair[1] }
    }
    $meet += , ([ordered]@{ days = $days; start = $m.startTime; end = $m.endTime; place = $m.buildingDescription; from = $m.startDate; to = $m.endDate })
    foreach ($i in @($m.instructors)) { if ($i.displayName -and $who -notcontains $i.displayName) { $who += $i.displayName } }
  }
  $seatOut = $null
  $auto = @()
  if ($seat) { $seatOut = @($seat.taken, $seat.limit, $seat.wait); $auto = @($seat.auto) }
  return [ordered]@{
    id = [string]$x.classNumber; type = $x.component; mode = $x.instructionMode; session = $x.sessionDescription
    seats = $seatOut; auto = $auto; teachers = @($who); meetings = @($meet)
  }
}

# Splits OSU's description from the prereqs that follow it.
function Split-About([string]$text) {
  $desc = $text -replace '\s+', ' '
  if ($desc -match 'Prereq(?: or concur)?:\s*(.*)$') { return $desc.Substring(0, $desc.Length - $Matches[0].Length).Trim(), $Matches[0].Trim() }
  return $desc, ''
}

# Which terms to fetch: everything after the current one, or the newest if nothing newer is out.
$allTerms = @((Read-Json "$api/searchableTermsV2").data.data | Sort-Object strm)
$now = Get-Date
$digit = if ($now.Month -le 4) { 2 } elseif ($now.Month -le 7) { 4 } else { 8 }
$current = '1{0:00}{1}' -f ($now.Year % 100), $digit
if ($Term) { $terms = @($allTerms | Where-Object { $Term -contains $_.strm }) }
else {
  $terms = @($allTerms | Where-Object { $_.strm -gt $current })
  if ($terms.Count -eq 0) { $terms = @($allTerms | Select-Object -Last 1) }
}
if ($terms.Count -eq 0) { throw 'OSU is not listing that term.' }

$wanted = @(@($req.requirements) + @($req.otherMajors) | ForEach-Object { $_.options } | Where-Object { $_ } | Select-Object -Unique)
$outTerms = [ordered]@{}

foreach ($t in $terms) {
  Write-Host "Reading $($t.descr) from OSU..."
  $courses = [ordered]@{}
  $sectionSeen = @{}
  $seatCache = @{}
  $seatDate = $null

  $batches = @()
  foreach ($s in $req.fetchSubjects) {
    $batches += , @{ rows = (Read-Search "q=&subject=$($s.ToLower())&academic-career=ugrd" $t.strm); theme = $null; ge = $null; match = '^[2-5]\d{3}' }
  }
  foreach ($code in $wanted) {
    $s, $n = $code.Split(' ')
    if ($req.fetchSubjects -contains $s) { continue }
    $batches += , @{ rows = (Read-Search "q=$n&subject=$($s.ToLower())" $t.strm); theme = $null; ge = $null; match = "^$n(\.\d+)?$" }
  }
  foreach ($theme in $req.themes) {
    $batches += , @{ rows = (Read-Search ('q=&gen-categories=' + [uri]::EscapeDataString($theme)) $t.strm); theme = $theme; ge = $null; match = '.' }
  }
  foreach ($g in $req.foundations) {
    $batches += , @{ rows = (Read-Search ('q=&academic-career=ugrd&gen-categories=' + [uri]::EscapeDataString($g.category)) $t.strm); theme = $null; ge = $g.id; match = '\d(?!.*[HE]$)' }
  }

  foreach ($b in $batches) {
    foreach ($row in $b.rows) {
      $c = $row.course
      if ($c.catalogNumber -notmatch $b.match) { continue }
      $key = "$($c.subject) $($c.catalogNumber)"
      if (-not $courses.Contains($key)) {
        $desc, $pre = Split-About $c.description
        $courses[$key] = [ordered]@{
          title = $c.title; min = $c.minUnits; max = $c.maxUnits; about = $desc; prereq = $pre
          themes = @(); ge = @(); sections = New-Object Collections.ArrayList
        }
      }
      $entry = $courses[$key]
      if ($b.ge -and $entry.ge -notcontains $b.ge) { $entry.ge = @($entry.ge) + $b.ge }
      if ($b.theme -and $entry.themes -notcontains $b.theme) { $entry.themes = @($entry.themes) + $b.theme }

      if (-not $seatCache.ContainsKey($c.subject)) {
        $seatCache[$c.subject] = Read-Seats $c.subject $t.strm
        if ($seatCache[$c.subject].updated) { $seatDate = $seatCache[$c.subject].updated }
      }
      foreach ($x in @($row.sections)) {
        $id = [string]$x.classNumber
        if ($sectionSeen.ContainsKey("$key|$id")) { continue }
        $sectionSeen["$key|$id"] = $true
        $seat = $seatCache[$c.subject].seats[$id]
        # 0/0 means the department has shut the section.
        if ($seat -and $seat.limit -eq 0) { continue }
        [void]$entry.sections.Add((New-Section $x $seat))
      }
    }
  }

  $kept = [ordered]@{}
  foreach ($k in ($courses.Keys | Sort-Object)) { if ($courses[$k].sections.Count -gt 0) { $kept[$k] = $courses[$k] } }
  $count = ($kept.Values | ForEach-Object { $_.sections.Count } | Measure-Object -Sum).Sum
  if ($kept.Count -lt 20) {
    Write-Host "  Only $($kept.Count) courses came back, so $($t.descr) was skipped."
    continue
  }
  $outTerms[$t.strm] = [ordered]@{ name = $t.descr; seatsUpdated = $seatDate; courses = $kept }
  Write-Host "  $($kept.Count) courses, $count sections"
}

if ($outTerms.Count -eq 0) { throw 'OSU returned too little data, so your saved classes were left alone.' }
$result = [ordered]@{ fetched = (Get-Date).ToString('yyyy-MM-ddTHH:mm:ss'); terms = $outTerms }
$json = $result | ConvertTo-Json -Depth 12 -Compress
[IO.File]::WriteAllText($outFile, "window.CLASSES = $json;`n", (New-Object Text.UTF8Encoding($false)))
Write-Host 'Saved the main class list.'

# Classes for the other majors, one file for each subject, so the page only loads the ones a student needs.
$subjectDir = Join-Path $root 'data\subjects'
$null = New-Item -ItemType Directory -Force -Path $subjectDir
$names = @($req.majorSubjects)
$titles = [ordered]@{}
$have = @{}
$empty = @()
$n = 0
foreach ($name in $names) {
  $n++
  Write-Progress -Activity 'Saving classes for other majors' -Status $name -PercentComplete (100 * $n / $names.Count)
  $byTerm = [ordered]@{}
  foreach ($code in $outTerms.Keys) {
    $rows = Read-Search "q=&subject=$($name.ToLower())&academic-career=ugrd" $code
    if ($rows.Count -eq 0) { continue }
    $seatList = (Read-Seats $name $code).seats
    $list = [ordered]@{}
    $seen = @{}
    foreach ($row in $rows) {
      $c = $row.course
      if ($c.subject -ne $name -or $c.catalogNumber -notmatch '^[1-5]\d{3}') { continue }
      $key = "$($c.subject) $($c.catalogNumber)"
      foreach ($x in @($row.sections)) {
        $id = [string]$x.classNumber
        if ($seen["$key|$id"] -or $x.component -eq 'Independent Study') { continue }
        $seen["$key|$id"] = $true
        $seat = $seatList[$id]
        if ($seat -and $seat.limit -eq 0) { continue }
        if (-not $list.Contains($key)) {
          $desc, $pre = Split-About $c.description
          $list[$key] = [ordered]@{ title = $c.title; min = $c.minUnits; max = $c.maxUnits; about = $desc; prereq = $pre; themes = @(); ge = @(); sections = New-Object Collections.ArrayList }
          $titles[$key] = $true
        }
        [void]$list[$key].sections.Add((New-Section $x $seat))
      }
    }
    if ($list.Count) { $byTerm[$code] = $list }
  }
  # A subject with no classes still gets an empty file, so the page can tell it from one that didn't load.
  $have["$name.js"] = $true
  if (-not $byTerm.Count) { $empty += $name }
  $text = ConvertTo-Json ([ordered]@{ subject = $name; terms = $byTerm }) -Depth 12 -Compress
  [IO.File]::WriteAllText((Join-Path $subjectDir "$name.js"), "(window.SUBJECTS ??= []).push($text);`n", (New-Object Text.UTF8Encoding($false)))
}
Write-Progress -Activity 'Saving classes for other majors' -Completed
if ($titles.Count -lt 200) { throw 'OSU returned too few classes, so the lists for other majors may be incomplete. Try again later.' }
# Subjects the planner no longer uses are removed, so nothing old is shown.
Get-ChildItem $subjectDir -Filter '*.js' | Where-Object { -not $have[$_.Name] } | Remove-Item
Write-Host "  $($have.Count) subjects, $($titles.Count) courses"
# A misspelled subject brings back nothing and looks the same as one with no classes this time.
foreach ($name in $empty) { Write-Host "CHECK THIS: No classes came back for $name. It may be misspelled in ""majorSubjects"" in data\requirements.js, or OSU may have no $name classes right now." -ForegroundColor Yellow }
Write-Host 'Done. Reload the planner to see the changes.'
