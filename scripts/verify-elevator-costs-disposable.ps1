& (Join-Path $PSScriptRoot 'invoke-disposable-postgres.ps1') 'elevator-costs' {
  function Invoke-Probe([string]$sql, [string]$failure) {
    $sql | docker exec -i $container psql -q -v ON_ERROR_STOP=1 -U postgres -d farmrx_disposable
    if ($LASTEXITCODE -ne 0) { throw $failure }
  }
  Get-ChildItem (Join-Path $root 'supabase/migrations') -Filter '*.sql' | Sort-Object Name | ForEach-Object {
    Invoke-Probe (Get-Content -Raw $_.FullName) "Migration failed: $($_.Name)"
  }
  Invoke-Probe (Get-Content -Raw (Join-Path $root 'scripts/grain-elevator-costs.disposable.sql')) 'Elevator cost RPC, permissions, or isolation proof failed.'

  $row = docker exec $container psql -qAt -v ON_ERROR_STOP=1 -U postgres -d farmrx_disposable -c "select farm.id || '|' || epoch.access_epoch || '|' || cost.updated_at from public.farms farm join public.farm_access_epochs epoch on epoch.farm_id=farm.id and epoch.user_id='00000000-0000-4000-8000-000000000002' join public.grain_elevator_costs cost on cost.farm_id=farm.id and cost.elevator_key='home elevator' where farm.created_by='00000000-0000-4000-8000-000000000002'"
  if ($LASTEXITCODE -ne 0 -or $row -notmatch '^([0-9a-f-]{36})\|([0-9]+)\|(.+)$') { throw 'Could not read the disposable version for the concurrent elevator cost proof.' }
  $farmId, $epoch, $version = $Matches[1], $Matches[2], $Matches[3]
  $base = "select set_config('request.jwt.claims','{`"role`":`"authenticated`",`"sub`":`"00000000-0000-4000-8000-000000000002`"}',false); select set_config('request.headers',jsonb_build_object('x-farm-rx-expected-user-id','00000000-0000-4000-8000-000000000002','x-farm-rx-access-epochs',jsonb_build_object('$farmId',$epoch)::text)::text,false);"
  $firstSql = "set role authenticated; $base begin; select pg_advisory_xact_lock(hashtextextended('$farmId' || chr(31) || 'home elevator',0)); select pg_sleep(1); select public.save_grain_elevator_cost('$farmId','home elevator',0.56,'$version'); commit;"
  $secondSql = "set role authenticated; $base select public.save_grain_elevator_cost('$farmId','home elevator',0.57,'$version');"
  $lockHash = docker exec $container psql -qAt -v ON_ERROR_STOP=1 -U postgres -d farmrx_disposable -c "select hashtextextended('$farmId' || chr(31) || 'home elevator',0)"
  if ($LASTEXITCODE -ne 0 -or $lockHash -notmatch '^-?[0-9]+$') { throw 'Could not form the disposable per-elevator advisory-lock marker.' }
  $lockMarkerSql = "select exists(select 1 from pg_locks where locktype='advisory' and granted and objsubid=1 and classid=((($lockHash)::bigint >> 32) & 4294967295)::oid and objid=((($lockHash)::bigint) & 4294967295)::oid)"
  $first = Start-Job -ArgumentList $container,$firstSql -ScriptBlock {
    param($containerId,$sql)
    $prior = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try { $output = @($sql | docker exec -i $containerId psql -q -v ON_ERROR_STOP=1 -U postgres -d farmrx_disposable 2>&1); $code = $LASTEXITCODE }
    finally { $ErrorActionPreference = $prior }
    [pscustomobject]@{ ExitCode = $code; Output = ($output -join "`n") }
  }
  try {
    $lockHeld = $false
    for ($attempt = 0; $attempt -lt 40; $attempt++) {
      $lockMarker = docker exec $container psql -qAt -v ON_ERROR_STOP=1 -U postgres -d farmrx_disposable -c $lockMarkerSql
      if ($LASTEXITCODE -ne 0) { throw 'Could not inspect the disposable per-elevator advisory lock.' }
      if ($lockMarker -eq 't') { $lockHeld = $true; break }
      Start-Sleep -Milliseconds 100
    }
    if (!$lockHeld) {
      $firstResult = Receive-Job -Job $first -Wait -ErrorAction Stop
      throw "The first disposable elevator transaction did not acquire its test lock. $($firstResult.Output)"
    }
    $prior = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try { $secondOutput = @($secondSql | docker exec -i $container psql -q -v ON_ERROR_STOP=1 -U postgres -d farmrx_disposable 2>&1); $secondCode = $LASTEXITCODE }
    finally { $ErrorActionPreference = $prior }
    $firstResult = Receive-Job -Job $first -Wait -ErrorAction Stop
    if ($first.State -ne 'Completed') { throw 'The first disposable elevator transaction did not finish.' }
  } finally {
    Remove-Job -Job $first -Force
  }
  if ($firstResult.ExitCode -ne 0 -or $secondCode -eq 0 -or ($secondOutput -join "`n") -notmatch 'FARM_RX_ELEVATOR_COST_CHANGED') {
    throw "Concurrent elevator saves did not resolve as one success and one stale rejection. First=$($firstResult.Output) Second=$($secondOutput -join "`n")"
  }
  docker exec $container psql -q -v ON_ERROR_STOP=1 -U postgres -d farmrx_disposable -c "do `$`$ begin if (select cost_per_bushel from public.grain_elevator_costs where farm_id='$farmId' and elevator_key='home elevator')<>0.56 then raise exception 'the concurrent stale save overwrote the winner'; end if; end `$`$;" | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'The concurrent stale elevator save changed the winner.' }
  Write-Output 'PROBE disposable grain elevator costs and concurrent stale-write rejection: PASS'
}
