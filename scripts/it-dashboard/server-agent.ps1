<#
  Dashboard TI - server agent (2026-12-11).

  Runs on each Windows server as a scheduled task every 5 minutes. It only READS
  the performance of this same server (CPU, memory, disks, uptime) and sends it
  to SynerLink. It opens no ports and gives nobody access to the server.

  Install (PowerShell as administrator, once per server):
    1. Copy this file to C:\ProgramData\SynerLink\server-agent.ps1
    2. Create C:\ProgramData\SynerLink\agent.key with the key (one line). Only
       SYSTEM and Administrators should read that folder.
    3. Register the task:
       $a = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument '-NoProfile -ExecutionPolicy Bypass -File C:\ProgramData\SynerLink\server-agent.ps1 -Url https://<synerlink>/api/it-dashboard/server-metrics'
       $t = New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 5)
       Register-ScheduledTask -TaskName 'SynerLink server agent' -Action $a -Trigger $t -User 'SYSTEM' -RunLevel Highest
  Test by hand:  .\server-agent.ps1 -Url https://<synerlink>/api/it-dashboard/server-metrics -Verbose
  Uninstall:     Unregister-ScheduledTask -TaskName 'SynerLink server agent' -Confirm:$false
#>
param(
  [Parameter(Mandatory = $true)][string]$Url,
  [string]$KeyFile = 'C:\ProgramData\SynerLink\agent.key'
)

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$key = (Get-Content -Path $KeyFile -TotalCount 1).Trim()

$os = Get-CimInstance Win32_OperatingSystem
$cpu = (Get-CimInstance Win32_Processor | Measure-Object -Property LoadPercentage -Average).Average
$memTotalMb = [math]::Round($os.TotalVisibleMemorySize / 1024)
$memUsedPct = [math]::Round((1 - ($os.FreePhysicalMemory / $os.TotalVisibleMemorySize)) * 100, 2)
$uptimeHours = [math]::Round(((Get-Date) - $os.LastBootUpTime).TotalHours, 1)

$disks = @(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | ForEach-Object {
  @{ name = $_.DeviceID; sizeGb = [math]::Round($_.Size / 1GB, 1); freeGb = [math]::Round($_.FreeSpace / 1GB, 1) }
})

$body = @{
  host        = $env:COMPUTERNAME
  cpuPct      = [math]::Round([double]$cpu, 2)
  memUsedPct  = $memUsedPct
  memTotalMb  = $memTotalMb
  uptimeHours = $uptimeHours
  osName      = $os.Caption
  disks       = $disks
} | ConvertTo-Json -Depth 4 -Compress

$res = Invoke-RestMethod -Method Post -Uri $Url -Body $body -ContentType 'application/json; charset=utf-8' `
  -Headers @{ Authorization = "Bearer $key" } -TimeoutSec 20
Write-Verbose ("Enviado: " + ($res | ConvertTo-Json -Compress))
