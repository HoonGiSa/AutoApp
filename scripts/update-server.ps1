# 미니PC에서 하루 서버를 최신 코드로 바꿉니다: 받기 → 테스트 → (통과하면) 서버 재시작 → 응답 확인.
# 노트북에서는 `npm run update:minipc` 한 줄로 실행합니다 (scripts/update-minipc.mjs가 ssh로 이 파일을 실행).
# 미니PC에서 직접: powershell -NoProfile -ExecutionPolicy Bypass -File scripts\update-server.ps1
# 테스트가 실패하면 서버를 건드리지 않습니다 (지금 돌고 있는 버전 유지).

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine')
$env:GIT_TERMINAL_PROMPT = '0'
$Task = 'Haru Server'
$Log = 'logs\server.log'
$MaxLogBytes = 5MB

function Stop-Update($message) { Write-Host "중단: $message"; exit 1 }

Set-Location (Split-Path $PSScriptRoot -Parent)

# 1. 받기: 미니PC에서 고친 파일이 있으면 받기가 막히므로 먼저 알려 줍니다.
$dirty = git status --porcelain
if ($dirty) { Stop-Update "미니PC 저장소에 고친 파일이 있습니다. 확인 후 'git checkout -- .'로 되돌리세요.`n$($dirty -join "`n")" }
$before = git rev-parse --short HEAD
git pull --ff-only --quiet 2>&1 | ForEach-Object { "$_" }
if ($LASTEXITCODE -ne 0) { Stop-Update '코드를 받지 못했습니다.' }
$after = git rev-parse --short HEAD
if ($before -eq $after) { Write-Host "이미 최신입니다: $(git log --oneline -1)" }
else { Write-Host "받음: $before → $after"; git log --oneline "$before..$after" }

# 2. 테스트
$ErrorActionPreference = 'Continue'
$result = npm test 2>&1
$ErrorActionPreference = 'Stop'
$summary = $result | Select-String '^\S+ (pass|fail) '
$summary | ForEach-Object { Write-Host "테스트 $($_.Line.Substring(2))" }
if ($LASTEXITCODE -ne 0) {
  $result | Select-String '^not ok|✖' | Select-Object -First 10 | ForEach-Object { Write-Host $_.Line }
  Stop-Update '테스트 실패. 서버는 이전 버전 그대로 둡니다.'
}

# 3. 재시작 (멈춘 사이에 로그가 크면 server.old.log로 넘깁니다)
Stop-ScheduledTask -TaskName $Task
Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -like '*server.mjs*' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
Start-Sleep 1
if ((Test-Path $Log) -and (Get-Item $Log).Length -gt $MaxLogBytes) {
  Move-Item $Log 'logs\server.old.log' -Force
  Write-Host '로그가 5MB를 넘어 server.old.log로 넘겼습니다.'
}
Start-ScheduledTask -TaskName $Task

# 4. 응답 확인 (최대 15초). 작업 스케줄러가 시작 요청을 무시할 때가 있어(2026-12-07),
#    5초마다 서버 프로세스가 없으면 시작을 다시 요청합니다.
for ($i = 0; $i -lt 15; $i++) {
  Start-Sleep 1
  if ($i % 5 -eq 4 -and -not (Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*server.mjs*' })) {
    Write-Host '서버가 아직 안 켜져 다시 시작을 요청합니다.'
    Start-ScheduledTask -TaskName $Task
  }
  try {
    $status = Invoke-RestMethod -Uri 'http://127.0.0.1:4317/api/status' -TimeoutSec 2
    Write-Host "서버 정상 ($after)"
    exit 0
  } catch { }
}
Stop-Update "서버가 응답하지 않습니다. 미니PC의 $Log 를 확인하세요."
