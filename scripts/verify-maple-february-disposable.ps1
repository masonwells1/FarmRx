$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
. (Join-Path $root 'scripts/maple-season-browser.ps1')
$expectedProjectId = 'farmrx-farmer-simplicity-2027-local'
$expectedContainer = "supabase_db_$expectedProjectId"
$januaryProof = Join-Path $root 'scripts/verify-maple-january-disposable.ps1'
$februarySql = Join-Path $root 'tests/season/maple-2027-february.verify.sql'
$credentialHelperPath = Join-Path $root 'scripts/maple-season-credential.ps1'

. $credentialHelperPath

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { throw 'Docker CLI is required for the Maple February proof.' }
if (-not (Get-Command npx -ErrorAction SilentlyContinue)) { throw 'Node.js/npm with npx is required for the Maple February browser proof.' }

$supabase = if ($env:SUPABASE_GO_BINARY) { $env:SUPABASE_GO_BINARY } else { (Get-Command supabase -ErrorAction Stop).Source }
$boundary = Assert-MapleSeasonLocalBoundary -Root $root -Supabase $supabase -ExpectedProjectId $expectedProjectId -ExpectedContainer $expectedContainer

Push-Location $root
try {
  Enter-MapleSeasonCredential
  # January owns the one reset. Its completed local database is intentionally retained for February.
  & powershell -NoProfile -ExecutionPolicy Bypass -File $januaryProof
  if ($LASTEXITCODE -ne 0) { throw 'Continuous Maple January prerequisite failed.' }

  $runningContainers = @(docker ps --format '{{.Names}}')
  if ($LASTEXITCODE -ne 0 -or $runningContainers -notcontains $expectedContainer) {
    throw "Refusing February proof: expected disposable database container $expectedContainer is not running."
  }

  $env:DO_NOT_TRACK = '1'
  $boundary = Assert-MapleSeasonLocalBoundary -Root $root -Supabase $supabase -ExpectedProjectId $expectedProjectId -ExpectedContainer $expectedContainer
  $env:VITE_LOCAL_SUPABASE_PROJECT_REF = 'farmrxlocalsimplicity2027'
  $env:VITE_LOCAL_SUPABASE_URL = $boundary.ApiUrl
  $env:VITE_LOCAL_SUPABASE_PUBLISHABLE_KEY = $boundary.PublishableKey

  Invoke-MapleSeasonBrowserProof -Root $root -Config 'playwright.season-february.config.ts' -Scenario 'Maple February'

  if (-not (Invoke-MapleSeasonSqlFile -Path $februarySql -ExpectedContainer $expectedContainer)) { throw 'Maple February post-browser database assertions failed.' }

  Write-Output 'MAPLE_2027_FEBRUARY_DISPOSABLE_PASS'
} finally {
  Remove-Item Env:VITE_LOCAL_SUPABASE_PROJECT_REF -ErrorAction SilentlyContinue
  Remove-Item Env:VITE_LOCAL_SUPABASE_URL -ErrorAction SilentlyContinue
  Remove-Item Env:VITE_LOCAL_SUPABASE_PUBLISHABLE_KEY -ErrorAction SilentlyContinue
  Exit-MapleSeasonCredential
  $boundary = $null
  Pop-Location
}
