# Checks that exported mlc_RulesEngine packages carry the rule authoring tables, columns, Custom APIs,
# guard steps and filtered views.
param([Parameter(Mandatory)] [string[]] $Path)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
foreach ($file in $Path) {
  $zip = [IO.Compression.ZipFile]::OpenRead((Resolve-Path $file).Path)
  try {
    $reader = [IO.StreamReader]::new($zip.GetEntry('customizations.xml').Open())
    try { [xml]$xml = $reader.ReadToEnd() } finally { $reader.Dispose() }
    foreach ($field in @('mlc_draftof','mlc_draftbaseversion','mlc_isprivate','mlc_publishedrevision','mlc_publishedversion','mlc_draftstamp','mlc_publishhash','mlc_ruleset','mlc_lastimportedfrom','mlc_lastimportedon','mlc_sourcehash')) {
      if (!$xml.SelectSingleNode("//attribute[Name='$field']")) { throw "Package is missing $field" }
    }
    # Entity names are schema names (mlc_RuleRevision), so compare without case.
    $entities = @($xml.SelectNodes('//Entity/Name') | ForEach-Object InnerText)
    foreach ($table in @('mlc_rulerevision','mlc_publicationlock','mlc_ruleset')) {
      if ($entities -notcontains $table) { throw "Package is missing $table" }
    }
    # Custom APIs are packaged as customapis/<name>/customapi.xml, not in customizations.xml.
    foreach ($name in @('mlc_OpenRuleDraft','mlc_ReadPublishedRule','mlc_RestoreRuleDraft','mlc_CopyRule','mlc_ExportRule','mlc_ImportRule','mlc_ArchiveRule')) {
      $entry = $zip.GetEntry("customapis/$name/customapi.xml")
      if (!$entry) { throw "Package is missing authoring API $name" }
      $apiReader = [IO.StreamReader]::new($entry.Open())
      try { [xml]$api = $apiReader.ReadToEnd() } finally { $apiReader.Dispose() }
      if (!$api.SelectSingleNode('/customapi/plugintypeid')) { throw "Authoring API $name has no plug-in type" }
    }
    $guards = @($xml.SelectNodes('//SdkMessageProcessingStep') | Where-Object { $_.PluginTypeName -like 'MLC.RulesEngine.Plugin.RuleRevisionGuardPlugin,*' -and $_.Stage -eq '20' -and $_.Mode -eq '0' -and $_.Rank -eq '1' })
    # Configure-RuleAuthoring.ps1: Create/Update/Delete on 12 rule-owned tables (mlc_rule
    # Delete's is PreValidation, so 35 here), plus mlc_rule Delete at PreOperation,
    # SetState, Associate and Disassociate = 39. Change it with that table list.
    if ($guards.Count -ne 39) { throw "Expected 39 packaged synchronous configuration guards; found $($guards.Count)" }
    foreach ($table in @('mlc_rule','mlc_tableconfig')) {
      $field = if ($table -eq 'mlc_rule') { 'mlc_draftof' } else { 'mlc_isprivate' }
      $views = @($xml.SelectNodes("//savedquery/fetchxml/fetch/entity[@name='$table']"))
      if (!$views.Count -or @($views | Where-Object { !$_.SelectSingleNode("filter/condition[@attribute='$field']") }).Count) { throw "Package contains unfiltered $table views" }
    }
    Write-Host "Verified authoring components in $file."
  } finally { $zip.Dispose() }
}
