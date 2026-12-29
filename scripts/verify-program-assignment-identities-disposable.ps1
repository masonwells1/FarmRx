$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$expectedProjectId = 'farmrx-farmer-simplicity-2027-local'
$expectedContainer = "supabase_db_$expectedProjectId"
$configPath = Join-Path $root 'supabase/config.toml'
$startProof = Join-Path $root 'scripts/verify-maple-season-start-disposable.ps1'
$proofPath = Join-Path $root 'tests/season/program-assignment-identities.verify.sql'

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { throw 'Docker CLI is required for the Programs identity proof.' }
$config = Get-Content -Raw -LiteralPath $configPath
if ($config -notmatch ('(?m)^project_id\s*=\s*"' + [regex]::Escape($expectedProjectId) + '"\s*$')) {
  throw "Refusing reset: supabase/config.toml is not the expected disposable project $expectedProjectId."
}
$runningContainers = @(docker ps --format '{{.Names}}')
if ($LASTEXITCODE -ne 0 -or $runningContainers -notcontains $expectedContainer) {
  throw "Refusing reset: expected disposable database container $expectedContainer is not running."
}

Push-Location $root
try {
  & powershell -NoProfile -ExecutionPolicy Bypass -File $startProof
  if ($LASTEXITCODE -ne 0) { throw 'Canonical Maple start proof failed.' }
  Get-Content -Raw -LiteralPath $proofPath | docker exec -i $expectedContainer psql -U postgres -d postgres -v ON_ERROR_STOP=1 -P pager=off
  if ($LASTEXITCODE -ne 0) { throw 'Programs identity assertions failed.' }
  Write-Output 'PROGRAM_ASSIGNMENT_IDENTITIES_DISPOSABLE_PASS'
} finally {
  Pop-Location
}
