<#
.SYNOPSIS
  Checks that the exported packages carry the release version, and a plug-in signed with the release key.
#>
param(
  [Parameter(Mandatory)] [string] $ExportDir,
  # 0 is an export without a release, so its version is not checked.
  [Parameter(Mandatory)] [string] $Version
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$dll = Join-Path ([IO.Path]::GetTempPath()) "MLCRulesEnginePlugin-$PID.dll"
foreach ($solution in 'mlc_RulesEngine', 'mlc_RulesEngineScheduler') {
  foreach ($flavor in 'managed', 'unmanaged') {
    $file = "${solution}_$flavor.zip"
    $zip = [IO.Compression.ZipFile]::OpenRead((Resolve-Path (Join-Path $ExportDir $file)).Path)
    try {
      if ($Version -ne '0') {
        $reader = [IO.StreamReader]::new($zip.GetEntry('solution.xml').Open())
        try { [xml]$xml = $reader.ReadToEnd() } finally { $reader.Dispose() }
        $actual = $xml.ImportExportXml.SolutionManifest.Version
        if ($actual -ne $Version) { throw "$file has version $actual, not $Version." }
      }
      if ($solution -eq 'mlc_RulesEngine') {
        $entry = @($zip.Entries | Where-Object Name -eq 'MLCRulesEnginePlugin.dll')
        if ($entry.Count -ne 1) { throw "$file has no plug-in assembly, or more than one." }
        try {
          [IO.Compression.ZipFileExtensions]::ExtractToFile($entry[0], $dll, $true)
          & "$PSScriptRoot/Assert-PluginIdentity.ps1" -DllPath $dll
        } finally { Remove-Item $dll -ErrorAction SilentlyContinue }
      }
    } finally { $zip.Dispose() }
    Write-Host "Verified $file."
  }
}
