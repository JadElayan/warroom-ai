$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $root
$target=Join-Path $root '.warroom-dev\WarRoom'
New-Item -ItemType Directory -Force -Path $target | Out-Null
$node=(Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
if ((Get-AuthenticodeSignature -FilePath $node).Status -ne 'Valid' -or (node -p process.arch) -ne 'x64') {throw 'Use an official signed x64 Node.js installation.'}
$version=node --version
$license=Join-Path $root ".warroom-dev\NODE-LICENSE-$version.txt"
if (!(Test-Path -LiteralPath $license)) {Invoke-WebRequest -Uri "https://raw.githubusercontent.com/nodejs/node/$version/LICENSE" -OutFile $license}
$program=Join-Path $target 'War Room.exe'
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:winexe /codepage:65001 /r:System.Web.Extensions.dll "/out:$program" desktop\WarRoom.cs
if($LASTEXITCODE){throw 'Windows build failed.'}
$smoke=Start-Process -FilePath $program -ArgumentList '--smoke' -Wait -PassThru -WindowStyle Hidden
if($smoke.ExitCode){throw 'Windows form smoke test failed.'}
Copy-Item -LiteralPath $node,'dist\desktop.js','LICENSE' -Destination $target
Copy-Item -LiteralPath $license -Destination (Join-Path $target 'NODE-LICENSE.txt')
Set-Content -LiteralPath (Join-Path $target 'package.json') -Encoding ascii -Value '{"type":"module"}'
$zip=Join-Path $root '.warroom-dev\War-Room-Windows-x64.zip'
Compress-Archive -LiteralPath @('War Room.exe','desktop.js','node.exe','LICENSE','NODE-LICENSE.txt','package.json').ForEach({Join-Path $target $_}) -DestinationPath $zip -Force
Get-FileHash -LiteralPath $zip
