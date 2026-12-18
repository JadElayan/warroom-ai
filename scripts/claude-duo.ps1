param([ValidateSet('Main','Second')] [string]$ProfileName, [switch]$Login, [switch]$SmokeTest)
$ErrorActionPreference = 'Stop'

function Get-DuoArguments([string]$Folder, [string]$Name, [bool]$SignIn) {
    if ($Name -notin 'Main','Second' -or !(Test-Path -LiteralPath $Folder -PathType Container)) {
        throw 'Select a valid profile and project folder.'
    }
    $path = (Get-Item -LiteralPath $Folder).FullName.TrimEnd('\') + '\.'
    $argsLine = '-w ClaudeDuo new-tab --title "Claude | {0}" --suppressApplicationTitle -d "{1}" powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File "{2}" -ProfileName {0}' -f $Name,$path,$PSCommandPath
    if ($SignIn) { $argsLine += ' -Login' }
    return $argsLine
}

function Set-DuoEnvironment([string]$Name) {
    if ($Name -eq 'Second') {
        $env:CLAUDE_CONFIG_DIR = Join-Path $env:LOCALAPPDATA 'ClaudeDuo\Second'
    } elseif ($Name -ne 'Main') { throw 'Unknown profile' }
    foreach ($key in 'ANTHROPIC_API_KEY','ANTHROPIC_AUTH_TOKEN','CLAUDE_CODE_OAUTH_TOKEN','ANTHROPIC_BASE_URL','CLAUDE_CODE_USE_BEDROCK','CLAUDE_CODE_USE_VERTEX','CLAUDE_CODE_USE_FOUNDRY') {
        [Environment]::SetEnvironmentVariable($key,$null,'Process')
    }
}

if ($MyInvocation.InvocationName -eq '.') { return }
if ($ProfileName) {
    Set-DuoEnvironment $ProfileName
    try {
        $cli = (Get-Command claude.exe -CommandType Application -ErrorAction Stop).Source
        if ($Login) {
            & $cli auth login
            if ($LASTEXITCODE) { throw 'Sign-in did not finish.' }
        }
        & $cli
        if ($LASTEXITCODE) { throw "Claude exited with code $LASTEXITCODE." }
    } catch {
        Write-Host $_ -ForegroundColor Red
        Read-Host 'Press Enter to close'
        exit 1
    }
    exit 0
}

Add-Type -AssemblyName System.Windows.Forms
[Windows.Forms.Application]::EnableVisualStyles()
$form = New-Object Windows.Forms.Form
$form.Text = 'Claude Duo'
$form.ClientSize = New-Object Drawing.Size(570,328)
$form.StartPosition = 'CenterScreen'
$form.FormBorderStyle = 'FixedDialog'
$form.MaximizeBox = $false
$form.BackColor = '#18191D'
$form.ForeColor = '#F5F2EA'
$form.Font = New-Object Drawing.Font('Segoe UI',10)

function Add-DuoControl($Type,$Text,$X,$Y,$Width,$Height) {
    $item = New-Object "Windows.Forms.$Type"
    $item.SetBounds($X,$Y,$Width,$Height)
    $item.Text = $Text
    if ($Type -eq 'Button') {
        $item.FlatStyle = 'Flat'
        $item.FlatAppearance.BorderSize = 0
        $item.BackColor = '#34363E'
        $item.Cursor = 'Hand'
    }
    $form.Controls.Add($item)
    return $item
}
$title = Add-DuoControl Label 'Claude Duo' 24 16 340 40
$title.Font = New-Object Drawing.Font('Segoe UI Semibold',19)
$folder = Add-DuoControl Label (Split-Path $PSScriptRoot) 26 72 396 28
$folder.AutoEllipsis = $true
$browse = Add-DuoControl Button 'Change folder' 424 62 120 34
$browse.Add_Click({
    $picker = New-Object Windows.Forms.FolderBrowserDialog
    $picker.SelectedPath = $folder.Text
    if ($picker.ShowDialog() -eq 'OK') { $folder.Text = $picker.SelectedPath }
    $picker.Dispose()
})
function Open-DuoTab($Name,$SignIn) {
    try {
        $line = Get-DuoArguments $folder.Text $Name $SignIn
        Start-Process wt.exe -ArgumentList $line
    } catch { [void][Windows.Forms.MessageBox]::Show($_.Exception.Message,'Could not open terminal') }
}
$y = 118
foreach ($name in 'Main','Second') {
    $null = Add-DuoControl Label "$name profile" 26 ($y+8) 200 32
    $loginButton = Add-DuoControl Button 'Sign in' 310 $y 104 38
    $loginButton.Tag = $name
    $loginButton.Add_Click({ Open-DuoTab $this.Tag $true })
    $openButton = Add-DuoControl Button 'Open Claude' 424 $y 120 38
    $openButton.Tag = $name
    $openButton.Add_Click({ Open-DuoTab $this.Tag $false })
    $y += 54
}
$both = Add-DuoControl Button 'Open both in Windows Terminal' 26 236 518 42
$both.BackColor = '#E8A283'
$both.ForeColor = '#18191D'
$both.Add_Click({ Open-DuoTab Main $false; Open-DuoTab Second $false })
$null = Add-DuoControl Label 'Separate sign-ins. Both tabs edit the same folder.' 26 289 518 28
if ($SmokeTest) { $form.Dispose(); return }
[void]$form.ShowDialog()
