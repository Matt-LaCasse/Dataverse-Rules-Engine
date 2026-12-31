<#
.SYNOPSIS
  Returns the release notes for a version: its CHANGELOG.md section, or a link to CHANGELOG.md when
  it has none. Links to files in the repository become links to the version's tag, because GitHub
  doesn't resolve them in release notes.
#>
param(
  [Parameter(Mandatory)] [string] $Version,
  [Parameter(Mandatory)] [string] $Repository,
  [string] $ChangelogPath = (Join-Path $PSScriptRoot '../CHANGELOG.md')
)
$ErrorActionPreference = 'Stop'
$section = $null
foreach ($line in Get-Content $ChangelogPath) {
  if ($null -ne $section -and $line -match '^## ') { break }
  if ($null -ne $section) { $section += "$line`n" }
  elseif ($line -match "^## $([regex]::Escape($Version))(\s|$)") { $section = '' }
}
if ($null -eq $section) {
  Write-Host "::warning::CHANGELOG.md has no ## $Version section. The release notes link to CHANGELOG.md."
  $section = "See [CHANGELOG.md](https://github.com/$Repository/blob/v$Version/CHANGELOG.md)."
}
$section = $section -replace '\]\((?!#|[a-z][a-z0-9+.-]*:)', "](https://github.com/$Repository/blob/v$Version/"
"$($section.Trim())`n`nVerify the download with ``sha256sum -c SHA256SUMS.txt``. See ""Verifying a release"" in the README.`n"
