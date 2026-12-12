#Requires -Version 7.2
[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidateSet('Export','Verify','Drill','RecoverOffline','ShowKey','List')][string]$Action,
    [ValidatePattern('^[D-Zd-z]$')][string]$Drive = 'D',
    [ValidatePattern('^atlas-[a-f0-9-]{36}$')][string]$Generation,
    [ValidatePattern('^[a-f0-9]{64}$')][string]$CurrentInventory,
    [switch]$PromptForKey
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'atlas-env.ps1')
$keyFile = Assert-ResearchPath (Join-Path $AtlasWorkspace.Config 'portable-key.clixml')
if ($Action -eq 'ShowKey') {
    # Deliberately reveal only in a local window. Never put the key on stdout or the clipboard.
    Add-Type -AssemblyName System.Windows.Forms
    $dialog = [Windows.Forms.Form]::new()
    $dialog.Text = 'Atlas recovery key'
    $dialog.ClientSize = [Drawing.Size]::new(660,140)
    $dialog.StartPosition = 'CenterScreen'
    $label = [Windows.Forms.Label]::new()
    $label.Text = 'Save this key in your password manager or on paper, separately from the backup disk.'
    $label.SetBounds(16,14,630,30)
    $box = [Windows.Forms.TextBox]::new()
    $box.ReadOnly = $true
    $box.UseSystemPasswordChar = $true
    $box.Font = [Drawing.Font]::new('Consolas',11)
    $box.SetBounds(16,48,628,32)
    $toggle = [Windows.Forms.CheckBox]::new()
    $toggle.Text = 'Reveal key'
    $toggle.SetBounds(16,88,180,32)
    $toggle.Add_CheckedChanged({ $box.UseSystemPasswordChar = -not $toggle.Checked })
    $dialog.Controls.AddRange(@($label,$box,$toggle))
    try {
        $box.Text = [pscredential]::new('atlas',(Import-Clixml -LiteralPath $keyFile)).GetNetworkCredential().Password
        $null = $dialog.ShowDialog()
    } finally { $box.Clear(); $dialog.Dispose() }
    return
}

$primary = Get-Partition -DriveLetter $ResearchWorkspace.Root[0]
$target = Get-Partition -DriveLetter $Drive
$volume = Get-Volume -DriveLetter $Drive
if ($primary.DiskNumber -eq $target.DiskNumber -or $volume.FileSystem -ne 'NTFS' -or $volume.HealthStatus -ne 'Healthy') {
    throw 'Portable recovery needs a healthy NTFS volume on a separate physical disk.'
}
$destination = $Drive.ToUpperInvariant() + ':\Xenolinguist-Recovery'
$marker = Join-Path $destination 'atlas-portable-v1'
if (-not (Test-Path -LiteralPath $destination)) {
    if ($Action -ne 'Export') { throw 'The recovery directory is missing.' }
    $null = New-Item -ItemType Directory -Path $destination
    $sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    icacls.exe $destination /inheritance:r /grant:r ("*" + $sid + ':(OI)(CI)F') | Out-Null
    if ($LASTEXITCODE) { throw 'Could not protect the new recovery directory.' }
    $null = New-Item -ItemType File -Path $marker -Value 'xenolinguist-atlas-portable-v1'
}
foreach ($item in @($destination,$marker)) {
    if ((Get-Item -LiteralPath $item -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Recovery location contains a link.' }
}
if ((Get-Content -LiteralPath $marker -Raw).Trim() -cne 'xenolinguist-atlas-portable-v1') { throw 'Unexpected recovery directory.' }
$copies = @(Get-ChildItem -LiteralPath $destination -Directory -Force | Where-Object Name -CMatch '^atlas-[a-f0-9-]{36}$')
foreach ($copy in $copies) {
    if ($copy.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Linked recovery directory.' }
    $receipt = Get-Item -LiteralPath (Join-Path $copy.FullName 'receipt.json') -Force
    if ($receipt.Attributes -band [IO.FileAttributes]::ReparsePoint -or $receipt.Length -gt 1024) { throw 'Invalid recovery receipt.' }
}
if ($Action -eq 'List') {
    $copies | Sort-Object CreationTimeUtc -Descending | ForEach-Object {
        $receipt = Get-Content -LiteralPath (Join-Path $_.FullName 'receipt.json') -Raw | ConvertFrom-Json
        [pscustomobject]@{ generation=$_.Name; inventory=$receipt.inventory; created=$_.CreationTimeUtc }
    } | Format-List
    return
}
if ($Action -eq 'RecoverOffline' -and (Get-NetTCPConnection -State Listen -LocalPort 4318 -ErrorAction SilentlyContinue)) {
    throw 'Stop the API before recovering a database for offline review.'
}
if ($Action -eq 'Export') {
    if ($PromptForKey) { throw 'Use the protected local key for export.' }
    if ($volume.SizeRemaining -lt 1GB) { throw 'Free at least one GiB on the destination before export.' }
    if (-not (Test-Path -LiteralPath $keyFile)) {
        if ($copies.Count) { throw 'Existing generations require the original recovery key.' }
        $secret = ConvertTo-SecureString -String ([Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)).ToLowerInvariant()) -AsPlainText -Force
        $secret | Export-Clixml -LiteralPath $keyFile -NoClobber
        $secret.Dispose()
    }
} elseif (-not $Generation -or -not $CurrentInventory) {
    throw 'Supply the selected generation name and the independently recorded current inventory ID.'
}
$secure = if ($PromptForKey -or -not (Test-Path -LiteralPath $keyFile)) { Read-Host 'Portable Atlas key' -AsSecureString } else { Import-Clixml -LiteralPath $keyFile }
$drillRoot = $null
$cluster = $null
Push-Location $ResearchWorkspace.Source
try {
    if ($Action -eq 'Drill') {
        if (Get-NetTCPConnection -State Listen -LocalPort 5438,4318 -ErrorAction SilentlyContinue) {
            throw 'Run the drill with the primary database and service stopped.'
        }
        $drillRoot = Assert-ResearchPath (Join-Path $AtlasWorkspace.Backup ('drill-' + [guid]::NewGuid().ToString('N')))
        $null = New-Item -ItemType Directory -Path $drillRoot
        $cluster = Join-Path $drillRoot 'postgres'
        $values = @{}
        foreach ($name in 'atlas_admin','atlas_auth','atlas_worker','atlas_app','auth_secret') {
            $values[$name] = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)).ToLowerInvariant()
        }
        $passwordFile = Join-Path $drillRoot 'init.tmp'
        try {
            [IO.File]::WriteAllText($passwordFile,$values.atlas_admin)
            Invoke-AtlasPostgres -Program initdb -Arguments @('-D',$cluster,'-U','atlas_admin','--auth=scram-sha-256',
                '--encoding=UTF8','--locale=C','--data-checksums',"--pwfile=$passwordFile") | Out-Null
        } finally { Remove-Item -LiteralPath $passwordFile -ErrorAction SilentlyContinue }
        [IO.File]::WriteAllLines((Join-Path $cluster 'postgresql.auto.conf'),@("listen_addresses = '127.0.0.1'",'port = 5438',
            "log_statement = 'none'","log_min_error_statement = 'panic'"))
        $starter = Start-Process -FilePath (Join-Path $AtlasWorkspace.Postgres 'pg_ctl.exe') -WindowStyle Hidden -PassThru -ArgumentList @(
            '-D',('"' + $cluster + '"'),'-l',('"' + (Join-Path $drillRoot 'postgres.log') + '"'),'-w','-t','60','start')
        if (-not $starter.WaitForExit(65000) -or $starter.ExitCode -ne 0) { throw 'Could not start the isolated recovery cluster.' }
        Initialize-AtlasDatabase -Values $values -DatabaseDirectory $cluster
        Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
    } else { $values = Get-AtlasSecrets }
    Set-AtlasNodeEnvironment -Secrets $values -Admin
    $env:ATLAS_PORTABLE_KEY = [pscredential]::new('atlas',$secure).GetNetworkCredential().Password
    if ($Action -eq 'Export') { $env:RESTIC_PASSWORD = $values.restic_password }
    $operation = if ($Action -eq 'Drill') { 'Verify' } else { $Action }
    & $ResearchWorkspace.Node --import tsx cloud/src/portable-cli.ts $operation $destination $Generation $CurrentInventory
    if ($LASTEXITCODE) { throw 'Portable Atlas recovery failed. Inspect the last verified generation before retrying.' }
} finally {
    $secure.Dispose()
    Remove-Item Env:ATLAS_PORTABLE_KEY,Env:RESTIC_PASSWORD,Env:ATLAS_ADMIN_DATABASE_URL,Env:PGPASSWORD -ErrorAction SilentlyContinue
    Pop-Location
    if ($cluster -and (Test-Path -LiteralPath (Join-Path $cluster 'PG_VERSION'))) {
        if (Test-Path -LiteralPath (Join-Path $cluster 'postmaster.pid')) {
            Invoke-AtlasPostgres -Program pg_ctl -Arguments @('-D',$cluster,'-w','-t','60','-m','fast','stop') | Out-Null
        }
        $checked = Assert-ResearchPath $drillRoot
        if ([IO.Path]::GetDirectoryName($checked) -ne $AtlasWorkspace.Backup -or
            [IO.Path]::GetFileName($checked) -cnotmatch '^drill-[a-f0-9]{32}$' -or
            (Test-Path -LiteralPath (Join-Path $cluster 'postmaster.pid'))) { throw 'Unsafe drill cleanup path.' }
        Remove-Item -LiteralPath $checked -Recurse -Force
    }
}
