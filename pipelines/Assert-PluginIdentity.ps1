<#
.SYNOPSIS
  Refuses a plug-in assembly that isn't signed with the release key.

.DESCRIPTION
  Dataverse registers a plug-in assembly by its strong name, so an assembly signed with another key
  can't upgrade an existing install. The expected token comes from the published public key, the
  one adopters check a download against, and that key file is itself checked against the token
  documented in README.md.
#>
param(
  [Parameter(Mandatory)] [string] $DllPath,
  [string] $PublicKeyPath = (Join-Path $PSScriptRoot '../MLC.RulesEngine.Plugin/MLC.Release.publickey'),
  [string] $ReleaseToken = 'afa001a03347422c'
)
$ErrorActionPreference = 'Stop'

# A token is the last 8 bytes of the SHA-1 of the public key blob, reversed.
$hash = [Security.Cryptography.SHA1]::HashData([IO.File]::ReadAllBytes((Resolve-Path $PublicKeyPath).Path))
[array]::Reverse($hash)
$expected = ($hash[0..7] | ForEach-Object { $_.ToString('x2') }) -join ''
if ($expected -cne $ReleaseToken) {
  throw "$PublicKeyPath has token $expected, not the documented release token $ReleaseToken."
}
$name = [Reflection.AssemblyName]::GetAssemblyName((Resolve-Path $DllPath).Path)
$actual = ($name.GetPublicKeyToken() | ForEach-Object { $_.ToString('x2') }) -join ''
if ($actual -cne $expected) {
  throw "The plug-in assembly is signed with the wrong key. Expected $expected, got '$actual'."
}
Write-Host "Release signing identity verified: $actual."
