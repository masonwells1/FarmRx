param(
  [Parameter(Mandatory)][string]$Proof,
  [Parameter(Mandatory)][scriptblock]$Verify
)

$ErrorActionPreference = 'Stop'
$name = "farmrx-$Proof-$([guid]::NewGuid().ToString('N'))"
$root = Split-Path -Parent $PSScriptRoot
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { throw "Docker CLI is required for the disposable $Proof proof but is not available on PATH." }

function Invoke-Probe([string]$sql, [string]$failure) {
  $sql | docker exec -i $container psql -q -v ON_ERROR_STOP=1 -U postgres -d farmrx_disposable
  if ($LASTEXITCODE -ne 0) { throw $failure }
}

function Invoke-ExpectedFailure([string]$sql, [string]$expected, [string]$failure) {
  $priorPreference = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $output = $sql | docker exec -i $container psql -q -v ON_ERROR_STOP=1 -U postgres -d farmrx_disposable 2>&1
    $exitCode = $LASTEXITCODE
  } finally { $ErrorActionPreference = $priorPreference }
  if ($exitCode -eq 0 -or ($output -join "`n") -notmatch [regex]::Escape($expected)) { throw $failure }
}

$id = docker run --rm -d --name $name -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=farmrx_disposable postgres:17
if ($LASTEXITCODE -ne 0) { throw "Disposable postgres:17 failed to start for $Proof." }
$container = $name
try {
  if ($id -isnot [string] -or $id -cnotmatch '^[0-9a-f]{64}$') { throw "Docker returned an invalid container ID for $Proof." }
  $container = $id
  $ready = $false
  for ($i = 0; $i -lt 30; $i++) {
    if ((docker exec $container sh -c 'grep -qx postgres /proc/1/comm && pg_isready -U postgres -d farmrx_disposable' 2>$null) -match 'accepting connections') { $ready = $true; break }
    Start-Sleep -Milliseconds 500
  }
  if (!$ready) { throw 'Disposable postgres:17 did not become ready.' }

  Invoke-Probe "create role anon nologin; create role authenticated nologin; create role service_role nologin; create schema auth; create table auth.users (id uuid primary key, email text); create function auth.uid() returns uuid language sql stable as `$`$ select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub', nullif(current_setting('request.jwt.claim.sub', true), ''))::uuid `$`$; create schema storage; create table storage.buckets (id text primary key, name text not null, public boolean not null default false, file_size_limit bigint, allowed_mime_types text[]); create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text not null, name text not null, owner uuid); alter table storage.objects enable row level security;" 'Disposable bootstrap failed.'
  & $Verify
} finally {
  docker rm -f $container 2>$null | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Disposable postgres:17 cleanup failed for $Proof." }
}
