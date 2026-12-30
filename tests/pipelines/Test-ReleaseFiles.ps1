# Tests pipelines/New-ReleaseFiles.ps1 and Get-ReleaseNotes.ps1.
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
function Assert($Condition, $Message) { if (!$Condition) { throw $Message } }
$work = Join-Path ([IO.Path]::GetTempPath()) "release-files-$PID"
try {
  $export = New-Item -ItemType Directory -Force "$work/export"
  foreach ($solution in 'mlc_RulesEngine', 'mlc_RulesEngineScheduler') {
    foreach ($flavor in 'managed', 'unmanaged') { Set-Content "$export/${solution}_$flavor.zip" "$solution $flavor" }
  }
  $files = & "$root/pipelines/New-ReleaseFiles.ps1" -ExportDir $export -OutDir "$work/release" -Version 0.2.0.0
  $expected = 'LICENSE', 'Migrate-FromAscentix.ps1', 'mlc_RulesEngine_0.2.0.0_managed.zip', 'mlc_RulesEngine_0.2.0.0_unmanaged.zip',
    'mlc_RulesEngineScheduler_0.2.0.0_managed.zip', 'mlc_RulesEngineScheduler_0.2.0.0_unmanaged.zip', 'NOTICE', 'SHA256SUMS.txt'
  $names = $files | ForEach-Object { Split-Path $_ -Leaf }
  Assert (-not (Compare-Object $expected $names)) "Unexpected release files: $($names -join ', ')"

  $text = [IO.File]::ReadAllText("$work/release/SHA256SUMS.txt")
  Assert (-not $text.Contains("`r")) 'SHA256SUMS.txt must have LF line endings'
  $lines = $text.TrimEnd("`n") -split "`n"
  Assert ($lines.Count -eq 5) "SHA256SUMS.txt covers the zips and the migration script, got $($lines.Count) lines"
  foreach ($line in $lines) {
    Assert ($line -cmatch '^([0-9a-f]{64})  (\S+)$') "Not a sha256sum line: $line"
    $hash, $name = $Matches[1], $Matches[2]
    Assert ((Get-FileHash "$work/release/$name").Hash -eq $hash) "Wrong checksum for $name"
  }

  Set-Content "$work/CHANGELOG.md" "# Changelog", '', '## 0.2.0.0 (2027-01-10)', '', '### Fixed', '- One. See [the page](docs/guide/a.md), [here](#x) and [out](https://example.com/b).', '', '## 0.2.0', '- Other.'
  $notes = { param($v) & "$root/pipelines/Get-ReleaseNotes.ps1" -Version $v -Repository owner/repo -ChangelogPath "$work/CHANGELOG.md" 6>$null }
  $text = & $notes '0.2.0.0'
  Assert ($text.StartsWith('### Fixed') -and $text.Contains('- One.') -and -not $text.Contains('- Other.')) "Wrong section: $text"
  Assert ($text.Contains('[the page](https://github.com/owner/repo/blob/v0.2.0.0/docs/guide/a.md)')) "A relative link must be absolute: $text"
  Assert ($text.Contains('[here](#x)') -and $text.Contains('[out](https://example.com/b)')) "Other links stay: $text"
  Assert ($text.Contains('sha256sum -c SHA256SUMS.txt')) 'The notes say how to verify the download'
  $text = & $notes '0.3.0.0'
  Assert ($text.Contains('https://github.com/owner/repo/blob/v0.3.0.0/CHANGELOG.md')) "Must link to the changelog: $text"
} finally { Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue }
'PASS: the release files, checksums and notes are right.'
