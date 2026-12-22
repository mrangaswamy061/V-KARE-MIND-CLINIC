$ErrorActionPreference = "Stop"
$RepoDir = Split-Path -Parent $PSScriptRoot
$ScriptPath = Join-Path $RepoDir "scripts\sync-patients-excel.mjs"
$NodeExe = (Get-Command node).Source
$TaskName = "VKARE-Excel-AutoSync"

$Action = New-ScheduledTaskAction -Execute $NodeExe -Argument "`"$ScriptPath`" --watch" -WorkingDirectory $RepoDir
$Trigger = New-ScheduledTaskTrigger -AtLogOn
$Settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)

Register-ScheduledTask -TaskName $TaskName -Action $Action -Trigger $Trigger -Settings $Settings -Force | Out-Null
Start-ScheduledTask -TaskName $TaskName
Write-Host "Registered and started Windows auto-sync task '$TaskName'."
