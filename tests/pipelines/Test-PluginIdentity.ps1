# Tests pipelines/Assert-PluginIdentity.ps1 against a Release build signed with the development key.
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$script = Join-Path $root 'pipelines/Assert-PluginIdentity.ps1'
$dll = Join-Path $root 'MLC.RulesEngine.Plugin/bin/Release/net462/MLC.RulesEngine.Plugin.dll'
function Refusal([hashtable] $Arguments) { try { & $script @Arguments 6>$null; '' } catch { $_.Exception.Message } }

$message = Refusal @{ DllPath = $dll }
if ($message -notlike '*signed with the wrong key*') { throw "A development build must be refused: '$message'" }
$message = Refusal @{ DllPath = $dll; ReleaseToken = '0000000000000000' }
if ($message -notlike '*not the documented release token*') { throw "A changed public key must be refused: '$message'" }

# With the development public key as the published one, the same build passes.
$key = Join-Path ([IO.Path]::GetTempPath()) "dev-$PID.publickey"
try {
  $name = [Reflection.AssemblyName]::GetAssemblyName($dll)
  [IO.File]::WriteAllBytes($key, $name.GetPublicKey())
  $token = ($name.GetPublicKeyToken() | ForEach-Object { $_.ToString('x2') }) -join ''
  $message = Refusal @{ DllPath = $dll; PublicKeyPath = $key; ReleaseToken = $token }
  if ($message) { throw "A matching key must pass: $message" }
} finally { Remove-Item $key -ErrorAction SilentlyContinue }
'PASS: Assert-PluginIdentity accepts only the release key.'
