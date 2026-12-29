#Requires -Version 7.4
[CmdletBinding()]
param(
  [Parameter(Mandatory)] [ValidatePattern('^https://')] [string] $EnvironmentUrl
)
$ErrorActionPreference = 'Stop'

function ConvertTo-JsonText($Node) {
  $options = [System.Text.Json.JsonSerializerOptions]::new()
  $options.Encoder = [System.Text.Encodings.Web.JavaScriptEncoder]::UnsafeRelaxedJsonEscaping
  return $Node.ToJsonString($options)
}

# JsonNode, not ConvertFrom-Json, which turns text that looks like a date into a date.
function Read-Entry([string] $Entry) {
  $node = $null
  try { $node = [System.Text.Json.Nodes.JsonNode]::Parse($Entry) } catch { }
  if ($node -isnot [System.Text.Json.Nodes.JsonObject] -or "$($node['Format'])" -ne '1' -or
      $node['Definition'] -isnot [System.Text.Json.Nodes.JsonObject] -or "$($node['Definition']['Format'])" -ne '1' -or
      $node['Definition']['Rows'] -isnot [System.Text.Json.Nodes.JsonArray]) {
    throw 'The export of this rule cannot be read.'
  }
  return , $node
}

# Converts only the names the engine owns: tables, columns and reference targets. Values are the user's.
function ConvertTo-NewEntry([string] $Entry) {
  $node = Read-Entry $Entry
  function Rename($Owner, $Property) {
    $name = "$($Owner[$Property])"
    if ($name.StartsWith('asx_', [StringComparison]::Ordinal)) { $Owner[$Property] = [System.Text.Json.Nodes.JsonValue]::Create('mlc_' + $name.Substring(4)) }
  }
  foreach ($row in $node['Definition']['Rows']) {
    Rename $row 'Entity'
    foreach ($attribute in $row['Attributes']) {
      Rename $attribute 'Key'
      if ($attribute['Value'] -is [System.Text.Json.Nodes.JsonObject]) { Rename $attribute['Value'] 'Entity' }
    }
  }
  return ConvertTo-JsonText $node
}

# The old solution's own tables that a rule runs on, reads or writes. They go when that solution is uninstalled.
function Get-OldTable([string] $Entry) {
  $node = Read-Entry $Entry
  $tables = foreach ($row in $node['Definition']['Rows']) {
    foreach ($attribute in $row['Attributes']) {
      if ("$($attribute['Key'])" -cin 'asx_tablelogicalname', 'asx_targettable') { "$($attribute['Value']['Value'])" }
    }
  }
  return @($tables | Where-Object { $_ -like 'asx_*' } | Sort-Object -Unique)
}

if ($MyInvocation.InvocationName -eq '.') { return }
