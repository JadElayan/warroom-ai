$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\..\scripts\claude-duo.ps1"
$env:CLAUDE_CONFIG_DIR = 'original'
$env:ANTHROPIC_API_KEY = 'test'
Set-DuoEnvironment Main
if ($env:CLAUDE_CONFIG_DIR -ne 'original' -or $env:ANTHROPIC_API_KEY) { throw 'Main isolation' }
Set-DuoEnvironment Second
if ($env:CLAUDE_CONFIG_DIR -ne (Join-Path $env:LOCALAPPDATA 'ClaudeDuo\Second')) { throw 'Second isolation' }
$line = Get-DuoArguments $PSScriptRoot Second $true
if (!$line.EndsWith('claude-duo.ps1" -ProfileName Second -Login')) { throw $line }
if ((Get-DuoArguments $PSScriptRoot Main $false) -match '-Login') { throw 'Unexpected login' }
foreach ($pair in @(@($PSScriptRoot,'Invalid'),@("$PSScriptRoot\missing-folder",'Main'))) {
    try { Get-DuoArguments $pair[0] $pair[1] } catch { continue }
    throw 'Invalid input accepted'
}
'Passed'
