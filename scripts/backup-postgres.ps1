param(
  [string]$Container = 'icms-postgres',
  [string]$DbUser = 'icms',
  [string]$DbName = 'icms_db',
  [string]$BackupDir = 'backups',
  [int]$RetentionDays = 14
)

$ErrorActionPreference = 'Stop'
if (-not (Test-Path $BackupDir)) {
  New-Item -ItemType Directory -Path $BackupDir | Out-Null
}

$timestamp = (Get-Date).ToUniversalTime().ToString('yyyyMMddTHHmmssZ')
$dumpFile = Join-Path $BackupDir "$DbName-$timestamp.dump"
$shaFile = "$dumpFile.sha256"

docker exec $Container pg_dump -U $DbUser -d $DbName --format=custom --no-owner --no-acl -f "/tmp/icms_backup.dump"
docker cp "${Container}:/tmp/icms_backup.dump" $dumpFile
docker exec $Container rm -f /tmp/icms_backup.dump

$hash = (Get-FileHash -Path $dumpFile -Algorithm SHA256).Hash.ToLowerInvariant()
"$hash  $(Split-Path $dumpFile -Leaf)" | Set-Content -Path $shaFile -Encoding ascii

if ($RetentionDays -gt 0) {
  $cutoff = (Get-Date).AddDays(-$RetentionDays)
  Get-ChildItem -Path $BackupDir -Filter "$DbName-*.dump*" | Where-Object { $_.LastWriteTime -lt $cutoff } | Remove-Item -Force
}

Write-Output "Backup created: $dumpFile (sha256: $hash)"
