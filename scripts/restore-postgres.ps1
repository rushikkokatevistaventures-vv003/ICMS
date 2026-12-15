param(
  [Parameter(Mandatory = $true)]
  [string]$BackupFile,
  [string]$Container = 'icms-postgres',
  [string]$DbUser = 'icms',
  [string]$TargetDb = 'icms_db'
)

$ErrorActionPreference = 'Stop'
if (-not (Test-Path $BackupFile)) {
  throw "Backup file not found: $BackupFile"
}

$shaFile = "$BackupFile.sha256"
if (Test-Path $shaFile) {
  $expected = ((Get-Content $shaFile -Raw).Trim() -split '\s+')[0].ToLowerInvariant()
  $actual = (Get-FileHash -Path $BackupFile -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($expected -ne $actual) {
    throw "Checksum mismatch for $BackupFile (expected $expected, got $actual)"
  }
}

docker cp $BackupFile "${Container}:/tmp/icms_restore.dump"
docker exec $Container psql -U $DbUser -d postgres -c "CREATE DATABASE `"$TargetDb`";" 2>$null
docker exec $Container pg_restore -U $DbUser -d $TargetDb --clean --if-exists --no-owner --no-acl /tmp/icms_restore.dump
docker exec $Container rm -f /tmp/icms_restore.dump

Write-Output "Restore completed into database '$TargetDb' from $BackupFile"
