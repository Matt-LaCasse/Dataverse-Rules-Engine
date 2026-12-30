# Tests pipelines/Assert-ReleasePackages.ps1.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$root = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$signed = (Get-ChildItem "$root/Solutions/mlc_RulesEngine/mlc_RulesEngine_managed/PluginAssemblies" -Recurse -Filter MLCRulesEnginePlugin.dll).FullName
$other = [psobject].Assembly.Location
$work = Join-Path ([IO.Path]::GetTempPath()) "release-packages-$PID"

function New-Package($Name, $Flavor, $Version, $Dll) {
  $file = "$work/${Name}_$Flavor.zip"
  Remove-Item $file -ErrorAction SilentlyContinue
  $zip = [IO.Compression.ZipFile]::Open($file, 'Create')
  try {
    $writer = [IO.StreamWriter]::new($zip.CreateEntry('solution.xml').Open())
    $writer.Write("<ImportExportXml><SolutionManifest><UniqueName>$Name</UniqueName><Version>$Version</Version></SolutionManifest></ImportExportXml>")
    $writer.Dispose()
    if ($Dll) { [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $Dll, 'PluginAssemblies/MLCRulesEnginePlugin-1/MLCRulesEnginePlugin.dll') }
  } finally { $zip.Dispose() }
}
function New-Export {
  foreach ($flavor in 'managed', 'unmanaged') {
    New-Package mlc_RulesEngine $flavor 0.2.0.0 $signed
    New-Package mlc_RulesEngineScheduler $flavor 0.2.0.0 $null
  }
}
function Expect($Version, $Pattern, $Case) {
  $message = try { & "$root/pipelines/Assert-ReleasePackages.ps1" -ExportDir $work -Version $Version 6>$null; '' } catch { $_.Exception.Message }
  if ($message -notlike $Pattern) { throw "${Case}: got '$message'" }
}
try {
  New-Item -ItemType Directory -Force $work | Out-Null
  New-Export
  Expect '0.2.0.0' '' 'Signed packages of the right version pass'
  Expect '0' '' 'An export run does not check the version'
  Expect '0.2.0.1' '*version 0.2.0.0*0.2.0.1*' 'Another version is refused'
  foreach ($flavor in 'managed', 'unmanaged') {
    New-Export; New-Package mlc_RulesEngine $flavor 0.2.0.0 $other
    Expect '0' '*wrong key*' "A $flavor package signed with another key is refused"
    New-Export; New-Package mlc_RulesEngine $flavor 0.2.0.0 $null
    Expect '0' '*no plug-in assembly*' "A $flavor package without the plug-in is refused"
    New-Export; New-Package mlc_RulesEngineScheduler $flavor 0.1.0.0 $null
    Expect '0.2.0.0' '*mlc_RulesEngineScheduler*0.1.0.0*' "A $flavor scheduler of another version is refused"
  }
} finally { Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue }
'PASS: release packages carry the release key and version.'
