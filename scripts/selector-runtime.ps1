#Requires -Version 7.2
[CmdletBinding()]
param([Parameter(Mandatory)][ValidateSet('start','stop')][string]$Action)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'research-env.ps1')
$work = Join-Path $env:XENO_RESEARCH_RESULTS 'r3-selector-v1'
$sealFile = Join-Path $work 'runtime.json'
$exe = (Get-Command llama-server -CommandType Application | Select-Object -First 1).Source
$port = 11440
$listener = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
if ($Action -eq 'stop') {
    if (-not $listener) { return }
    $seal = Get-Content -LiteralPath $sealFile -Raw | ConvertFrom-Json
    $p = Get-Process -Id $listener.OwningProcess
    if ($p.Id -ne $seal.pid -or $p.Path -ne $exe -or $p.StartTime.ToUniversalTime().Ticks.ToString() -ne $seal.startTicks) {
        throw 'The listener does not match this experiment.'
    }
    Stop-Process -InputObject $p
    return
}
if ($listener) { throw 'The dedicated selector port is occupied.' }
$base = Join-Path $ResearchWorkspace.Root 'data/training/lexical-candidate-v1/ollama-import/base.bf16.gguf'
$exeHash = (Get-FileHash -LiteralPath $exe).Hash.ToLowerInvariant()
$modelHash = (Get-FileHash -LiteralPath $base).Hash.ToLowerInvariant()
if ($exeHash -ne '99ac847e06a7d8515b38ce24b8aee52753003456f2a4c8c47992a42a7a932ed5' -or
    $modelHash -ne '6caa9ba7071e827ea4d2d06dea2781b2d9660cba90163a305ebb45d1bb00d759') {
    throw 'Runtime or model digest differs from the R3 protocol.'
}
[IO.Directory]::CreateDirectory($work) | Out-Null
$log = Join-Path $ResearchWorkspace.Root ('logs/r3-server-' + [guid]::NewGuid().ToString('N'))
$arguments = @('--model', ('"' + $base + '"'), '--host','127.0.0.1','--port',"$port",'--alias','r3-bf16',
    '--device','Vulkan0','-ngl','all','-c','2048','-np','1','-t','4','--no-webui','--no-warmup','--no-mmap','--direct-io')
$p = Start-Process -FilePath $exe -ArgumentList $arguments -PassThru -WindowStyle Hidden -RedirectStandardOutput ($log+'.out') -RedirectStandardError ($log+'.err')
$record = [ordered]@{ modelPath=$base; modelSha256=$modelHash; exeSha256=$exeHash; pid=$p.Id;
    startTicks=$p.StartTime.ToUniversalTime().Ticks.ToString(); log=$log; arguments=$arguments }
[IO.File]::WriteAllText($sealFile, ($record | ConvertTo-Json -Depth 4) + [char]10)
Write-Output "Started the verified GPU runtime on port $port. Log: $log"
