function Get-SeasonPublicSnapshot {
  param([Parameter(Mandatory)][scriptblock]$Query, [hashtable]$WhereOverrides = @{})
  $tables = @((& $Query "select tablename from pg_catalog.pg_tables where schemaname='public' order by tablename;") -split "`r?`n" | Where-Object { $_ })
  if (-not $tables.Count) { throw 'Season snapshot found no public tables.' }
  foreach ($name in $WhereOverrides.Keys) {
    if ($name -cnotin $tables) { throw "Unknown season snapshot table: $name" }
  }
  # One read-only transaction keeps every table on the same snapshot.
  $statements = foreach ($table in $tables) {
    if ($table -cnotmatch '^[a-z][a-z0-9_]*$') { throw 'Unsafe public table name.' }
    $where = if ($WhereOverrides.ContainsKey($table)) { [string]$WhereOverrides[$table] } else { 'true' }
    if ($where -cnotmatch '^[a-z0-9_ <>=:''().-]+$') { throw 'Unsafe season snapshot override.' }
    "select '$table', coalesce(jsonb_agg(to_jsonb(r) order by to_jsonb(r)::text),'[]'::jsonb)::text from (select * from public.`"$table`" where $where) r;"
  }
  $sequences = "select '__public_sequences', coalesce(jsonb_agg(jsonb_build_object('name',sequencename,'last_value',last_value) order by sequencename),'[]'::jsonb)::text from pg_catalog.pg_sequences where schemaname='public';"
  $snapshot = & $Query ("begin isolation level repeatable read read only;`n" + ($statements -join "`n") + "`n$sequences`ncommit;")
  $lines = @($snapshot -split "`r?`n")
  $expected = $tables + '__public_sequences'
  if ($lines.Count -ne $expected.Count) { throw 'Incomplete season snapshot.' }
  for ($i = 0; $i -lt $expected.Count; $i++) {
    if (-not $lines[$i].StartsWith("$($expected[$i])|[")) { throw 'Unexpected season snapshot output.' }
  }
  return $snapshot
}
