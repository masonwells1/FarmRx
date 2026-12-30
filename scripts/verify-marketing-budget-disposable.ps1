$ErrorActionPreference = 'Stop'
$name = "farmrx-marketing-budget-$PID"
$root = Split-Path -Parent $PSScriptRoot
$passed = $false
try {
  docker run --rm -d --name $name -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=farmrx_disposable postgres:16 | Out-Null
  $ready = $false
  for ($i = 0; $i -lt 30; $i++) { if ((docker exec $name sh -c 'grep -qx postgres /proc/1/comm && pg_isready -U postgres -d farmrx_disposable' 2>$null) -match 'accepting connections') { $ready = $true; break }; Start-Sleep -Milliseconds 500 }
  if (!$ready) { throw 'Disposable postgres:16 did not become ready.' }
  $bootstrap = "create role anon nologin; create role authenticated nologin; create role service_role nologin; create schema auth; create table auth.users (id uuid primary key, email text); create function auth.uid() returns uuid language sql stable as `$`$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid `$`$; create schema storage; create table storage.buckets (id text primary key, name text not null, public boolean not null default false, file_size_limit bigint, allowed_mime_types text[]); create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text not null, name text not null, owner uuid); alter table storage.objects enable row level security;"
  $bootstrap | docker exec -i $name psql -q -v ON_ERROR_STOP=1 -U postgres -d farmrx_disposable
  $beforeMigrations = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  Get-ChildItem (Join-Path $root 'supabase/migrations') -Filter '*.sql' | Sort-Object Name | ForEach-Object { (Get-Content -Raw $_.FullName) | docker exec -i $name psql -q -v ON_ERROR_STOP=1 -U postgres -d farmrx_disposable; if ($LASTEXITCODE -ne 0) { $ErrorActionPreference = $beforeMigrations; throw "Migration failed: $($_.Name)" } }
  $ErrorActionPreference = $beforeMigrations
  @'
insert into auth.users (id,email) values ('00000000-0000-4000-8000-000000000001','probe@example.test');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',false);
select set_config('request.headers',jsonb_build_object('x-farm-rx-expected-user-id','00000000-0000-4000-8000-000000000001','x-farm-rx-access-epochs',jsonb_build_object('00000000-0000-4000-8000-000000000010',1)::text)::text,false);
insert into public.farms (id,name,created_by) values ('00000000-0000-4000-8000-000000000010','Probe Farm','00000000-0000-4000-8000-000000000001');
insert into auth.users (id,email) values ('00000000-0000-4000-8000-000000000002','other@example.test');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000002',false);
select set_config('request.headers',jsonb_build_object('x-farm-rx-expected-user-id','00000000-0000-4000-8000-000000000002','x-farm-rx-access-epochs',jsonb_build_object('00000000-0000-4000-8000-000000000020',1)::text)::text,false);
insert into public.farms (id,name,created_by) values ('00000000-0000-4000-8000-000000000020','Other Probe Farm','00000000-0000-4000-8000-000000000002');
insert into public.crop_budgets (id,farm_id,crop_year,commodity_id,name,expected_yield_per_acre,expected_price_per_bushel) values ('00000000-0000-4000-8000-000000000200','00000000-0000-4000-8000-000000000020',2027,'corn_yellow','Private other budget',200,4.5);
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',false);
select set_config('request.headers',jsonb_build_object('x-farm-rx-expected-user-id','00000000-0000-4000-8000-000000000001','x-farm-rx-access-epochs',jsonb_build_object('00000000-0000-4000-8000-000000000010',1)::text)::text,false);
set role authenticated;
do $$
declare
  b jsonb;
  steps jsonb;
  first_id uuid := '00000000-0000-4000-8000-000000000100';
  second_id uuid := '00000000-0000-4000-8000-000000000110';
  saved public.crop_budgets%rowtype;
  original_stamp timestamptz;
begin
  b := jsonb_build_object('id',first_id,'farm_id','00000000-0000-4000-8000-000000000010','crop_year',2027,'commodity_id','corn_yellow','operating_entity_id',null,'enterprise_label',null,'name','Probe A','expected_yield_per_acre',200,'expected_price_per_bushel',4.5,'rp_coverage_pct',null,'rp_aph_yield',null,'rp_projected_price',null,'rp_premium_per_acre',null,'copied_from_budget_id',null,'notes',null);
  steps := jsonb_build_array(jsonb_build_object('id','00000000-0000-4000-8000-000000000101','budget_id',first_id,'axis','price','value',4,'sort_order',0),jsonb_build_object('id','00000000-0000-4000-8000-000000000102','budget_id',first_id,'axis','price','value',5,'sort_order',1),jsonb_build_object('id','00000000-0000-4000-8000-000000000103','budget_id',first_id,'axis','yield','value',180,'sort_order',0),jsonb_build_object('id','00000000-0000-4000-8000-000000000104','budget_id',first_id,'axis','yield','value',220,'sort_order',1));
  perform public.create_crop_budget_with_matrix('00000000-0000-4000-8000-000000000010',b,steps);
  b := jsonb_set(b,'{id}',to_jsonb(second_id)); b := jsonb_set(b,'{name}','"Probe B"');
  steps := jsonb_set(steps,'{0,budget_id}',to_jsonb(second_id)); steps := jsonb_set(steps,'{1,budget_id}',to_jsonb(second_id)); steps := jsonb_set(steps,'{2,budget_id}',to_jsonb(second_id)); steps := jsonb_set(steps,'{3,budget_id}',to_jsonb(second_id));
  steps := jsonb_set(steps,'{0,id}','"00000000-0000-4000-8000-000000000111"'); steps := jsonb_set(steps,'{1,id}','"00000000-0000-4000-8000-000000000112"'); steps := jsonb_set(steps,'{2,id}','"00000000-0000-4000-8000-000000000113"'); steps := jsonb_set(steps,'{3,id}','"00000000-0000-4000-8000-000000000114"');
  perform public.create_crop_budget_with_matrix('00000000-0000-4000-8000-000000000010',b,steps);
  select updated_at into original_stamp from public.crop_budgets where id=first_id;
  select * into saved from public.set_active_marketing_budget('00000000-0000-4000-8000-000000000010',first_id,75,0.125,null,original_stamp);
  if not saved.marketing_active or saved.profit_goal_per_acre <> 75 or saved.delivery_cost_per_bushel <> 0.125 then raise exception 'first activation values were not saved'; end if;
  select * into saved from public.set_active_marketing_budget('00000000-0000-4000-8000-000000000010',first_id,75,0.125,first_id,original_stamp);
  if not saved.marketing_active then raise exception 'same-value response retry was not idempotent'; end if;
  update public.crop_budgets set notes='farmrx:setup:Purdue 2027' where id=second_id returning updated_at into original_stamp;
  begin
    perform public.set_active_marketing_budget('00000000-0000-4000-8000-000000000010',second_id,100,0.25,first_id,original_stamp);
    raise exception 'an unfinished preset became the active marketing budget';
  exception when check_violation then
    if position('crop_budgets_marketing_setup_complete' in sqlerrm)=0 then raise; end if;
  end;
  if not (select marketing_active from public.crop_budgets where id=first_id) then raise exception 'refused switch deactivated the current budget'; end if;
  update public.crop_budgets set notes=null where id=second_id;
  select updated_at into original_stamp from public.crop_budgets where id=second_id;
  select * into saved from public.set_active_marketing_budget('00000000-0000-4000-8000-000000000010',second_id,100,0.25,first_id,original_stamp);
  if not saved.marketing_active or (select marketing_active from public.crop_budgets where id=first_id) then raise exception 'switch did not leave exactly the selected row active'; end if;
  begin perform public.set_active_marketing_budget('00000000-0000-4000-8000-000000000010',first_id,50,0,null,original_stamp); raise exception 'stale active selection was accepted'; exception when others then if position('MARKETING_BUDGET_CHANGED' in sqlerrm)=0 then raise; end if; end;
  begin perform public.set_active_marketing_budget('00000000-0000-4000-8000-000000000010',second_id,50,0,second_id,original_stamp - interval '1 second'); raise exception 'stale same-budget edit was accepted'; exception when others then if position('MARKETING_BUDGET_CHANGED' in sqlerrm)=0 then raise; end if; end;
  begin perform public.set_active_marketing_budget('00000000-0000-4000-8000-000000000020','00000000-0000-4000-8000-000000000200',25,0,null,original_stamp); raise exception 'another farmer budget was writable'; exception when others then if position('MARKETING_BUDGET_CHANGED' in sqlerrm)=0 then raise; end if; end;
  begin update public.crop_budgets set marketing_active=true where id=first_id; raise exception 'unique active-scope constraint was bypassed'; exception when unique_violation then null; end;
  begin update public.crop_budgets set delivery_cost_per_bushel='NaN'::numeric where id=second_id; raise exception 'NaN delivery cost was accepted'; exception when check_violation then null; end;
  begin perform public.set_active_marketing_budget('00000000-0000-4000-8000-000000000010',second_id,'NaN'::numeric,0,second_id,original_stamp); raise exception 'NaN profit goal was accepted'; exception when others then if position('invalid marketing budget settings' in sqlerrm)=0 then raise; end if; end;
  begin update public.crop_budgets set profit_goal_per_acre=-1 where id=second_id; raise exception 'negative goal was accepted'; exception when check_violation then null; end;
end $$;
do $append_test$
declare
  farm constant uuid := '00000000-0000-4000-8000-000000000010';
  kept jsonb := jsonb_build_object(
    'id',gen_random_uuid(),'farm_id',farm,'crop_year',2027,'commodity_id','corn_yellow',
    'operating_entity_id',null,'enterprise_label',null,'target_month','2027-03-01',
    'target_pct_of_production',10,'target_price',4.9,'breakeven_relative_pct',null,
    'deadline','2027-03-15','notes','Keep this target');
  extra jsonb := kept || jsonb_build_object('id',gen_random_uuid(),'target_month','2028-01-01',
    'target_pct_of_production',25,'target_price',5.05,'deadline',null,'notes',null);
  result int;
begin
  begin
    perform public.append_marketing_plan_targets('00000000-0000-4000-8000-000000000020',2027,'corn_yellow',null,null,jsonb_build_array(extra));
    raise exception 'An append to another farm was accepted';
  exception when others then
    if position('do not have permission' in sqlerrm)=0 then raise; end if;
  end;
  perform public.replace_marketing_plan_targets(farm,2027,'corn_yellow',null,null,jsonb_build_array(kept));
  select count(*) into result from public.append_marketing_plan_targets(farm,2027,'corn_yellow',null,null,jsonb_build_array(extra));
  if result <> 2 then raise exception 'Expected the original and added target'; end if;
  begin
    perform public.append_marketing_plan_targets(farm,2027,'corn_yellow',null,null,
      jsonb_build_array(kept || jsonb_build_object('id',gen_random_uuid(),'target_price',8)));
    raise exception 'Duplicate month was accepted';
  exception when others then
    if position('target month is duplicated' in sqlerrm)=0 then raise; end if;
  end;
  begin
    perform public.append_marketing_plan_targets(farm,2027,'corn_yellow',null,null,
      jsonb_build_array(extra || jsonb_build_object('id',gen_random_uuid(),'target_month','2027-08-01','target_pct_of_production',70)));
    raise exception 'Percentages over 100 were accepted';
  exception when others then
    if position('cannot exceed 100' in sqlerrm)=0 then raise; end if;
  end;
  if not exists(select 1 from public.marketing_plan_targets where id=(kept->>'id')::uuid
    and target_price=4.9 and target_pct_of_production=10 and notes='Keep this target' and deadline='2027-03-15')
    or (select count(*) from public.marketing_plan_targets where farm_id=farm) <> 2 then
    raise exception 'An existing target changed or a rejected addition persisted';
  end if;
end $append_test$;
do $settings_test$
declare
  farm constant uuid := '00000000-0000-4000-8000-000000000010';
  other_farm constant uuid := '00000000-0000-4000-8000-000000000020';
  saved public.marketing_plan_settings%rowtype;
  timing jsonb := '{"2027-05-01":{"delivery_month":"2027-10-01","payment_date":null}}'::jsonb;
begin
  select * into saved from public.save_marketing_plan_settings(
    farm,2027,'corn_yellow',null,null,10,30,80000,'2027-03-01',null,timing,null);
  if saved.harvest_month <> 10 or saved.pre_harvest_limit_pct <> 30
    or saved.storage_capacity_bushels <> 80000 or saved.cash_needed_by <> '2027-03-01'
    or saved.cash_need_amount is not null or saved.timing_by_month <> timing then
    raise exception 'Marketing settings did not save as submitted';
  end if;
  select * into saved from public.save_marketing_plan_settings(
    farm,2027,'corn_yellow',null,null,10,35,80000,'2027-03-01',25000,timing,saved.updated_at);
  if saved.pre_harvest_limit_pct <> 35 or saved.cash_need_amount <> 25000 then
    raise exception 'Marketing settings update did not persist';
  end if;
  begin
    perform public.save_marketing_plan_settings(
      farm,2027,'corn_yellow',null,null,10,35,80000,'2027-03-01',25000,timing,null);
    raise exception 'Stale marketing settings insert was accepted';
  exception when others then
    if position('MARKETING_PLAN_SETTINGS_CHANGED' in sqlerrm)=0 then raise; end if;
  end;
  begin
    perform public.save_marketing_plan_settings(
      farm,2027,'corn_yellow',null,null,10,35,80000,null,25000,timing,saved.updated_at);
    raise exception 'Cash amount without a date was accepted';
  exception when others then
    if position('marketing plan settings are invalid' in sqlerrm)=0 then raise; end if;
  end;
  begin
    perform public.save_marketing_plan_settings(
      farm,2027,'corn_yellow',null,null,10,35,80000,'2027-03-01',null,
      '{"2027-05-01":{"delivery_month":"2027-09-01","payment_date":null}}'::jsonb,saved.updated_at);
    raise exception 'Delivery before harvest was accepted';
  exception when others then
    if position('delivery must be on or after pricing and harvest' in sqlerrm)=0 then raise; end if;
  end;
  begin
    perform public.save_marketing_plan_settings(
      farm,2027,'corn_yellow',null,null,10,35,80000,'2027-03-01',null,
      '{"2027-05-01":{"delivery_month":"2027-10-01","payment_date":"2027-09-30"}}'::jsonb,saved.updated_at);
    raise exception 'Payment before delivery was accepted';
  exception when others then
    if position('payment must be on or after delivery' in sqlerrm)=0 then raise; end if;
  end;
  begin
    perform public.save_marketing_plan_settings(
      other_farm,2027,'corn_yellow',null,null,10,35,80000,'2027-03-01',null,timing,null);
    raise exception 'Another farm marketing settings write was accepted';
  exception when others then
    if position('do not have permission' in sqlerrm)=0 then raise; end if;
  end;
  if (select count(*) from public.marketing_plan_settings where farm_id=farm) <> 1 then
    raise exception 'Rejected marketing settings created extra rows';
  end if;
end $settings_test$;
do $atomic_test$
declare
  farm constant uuid := '00000000-0000-4000-8000-000000000010'; saved public.marketing_plan_settings%rowtype;
  expected jsonb; fresh jsonb; added jsonb; result jsonb; added_id uuid := gen_random_uuid(); original_notes text;
begin
  select * into saved from public.marketing_plan_settings where farm_id=farm and crop_year=2027;
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'updated_at',updated_at) order by id),'[]'::jsonb) into expected from public.marketing_plan_targets where farm_id=farm and crop_year=2027 and commodity_id='corn_yellow';
  result := public.save_marketing_plan_and_targets(farm,2027,'corn_yellow',null,null,saved.harvest_month,saved.pre_harvest_limit_pct,90000,saved.cash_needed_by,saved.cash_need_amount,saved.timing_by_month,saved.updated_at,expected,'[]'::jsonb);
  if (result->'settings'->>'storage_capacity_bushels')::numeric <> 90000 or jsonb_array_length(result->'targets') <> 0 or (select count(*) from public.marketing_plan_targets where farm_id=farm and crop_year=2027 and commodity_id='corn_yellow') <> 2 then raise exception 'Settings-only save differs. storage %, returned %, stored %', result->'settings'->>'storage_capacity_bushels',jsonb_array_length(result->'targets'),(select count(*) from public.marketing_plan_targets where farm_id=farm and crop_year=2027 and commodity_id='corn_yellow'); end if;
  select * into saved from public.marketing_plan_settings where farm_id=farm and crop_year=2027;
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'updated_at',updated_at) order by id),'[]'::jsonb) into expected from public.marketing_plan_targets where farm_id=farm and crop_year=2027 and commodity_id='corn_yellow';
  added := jsonb_build_object('id',added_id,'farm_id',farm,'crop_year',2027,'commodity_id','corn_yellow','operating_entity_id',null,'enterprise_label',null,'target_month','2027-07-01','target_pct_of_production',10,'target_price',5.05,'breakeven_relative_pct',null,'deadline',null,'notes','Added with checks');
  result := public.save_marketing_plan_and_targets(farm,2027,'corn_yellow',null,null,saved.harvest_month,saved.pre_harvest_limit_pct,90000,saved.cash_needed_by,saved.cash_need_amount,saved.timing_by_month,saved.updated_at,expected,jsonb_build_array(added));
  if jsonb_array_length(result->'targets') <> 1 or result->'targets'->0->>'id' <> added_id::text or (select count(*) from public.marketing_plan_targets where farm_id=farm and crop_year=2027 and commodity_id='corn_yellow') <> 3 then raise exception 'Atomic save did not return exactly the newly added target and keep earlier months'; end if;
  select * into saved from public.marketing_plan_settings where farm_id=farm and crop_year=2027;
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'updated_at',updated_at) order by id),'[]'::jsonb) into expected from public.marketing_plan_targets where farm_id=farm and crop_year=2027 and commodity_id='corn_yellow';
  select notes into original_notes from public.marketing_plan_targets where id=(expected->0->>'id')::uuid;
  update public.marketing_plan_targets set notes=coalesce(notes,'') || ' touched',updated_at=clock_timestamp() where id=(expected->0->>'id')::uuid;
  -- set_updated_at uses transaction_timestamp(); this probe runs in one
  -- transaction, so represent the concurrent writer with a stale version token.
  expected := pg_catalog.jsonb_set(expected,'{0,updated_at}',pg_catalog.to_jsonb((expected->0->>'updated_at')::timestamptz - interval '1 second'));
  begin perform public.save_marketing_plan_and_targets(farm,2027,'corn_yellow',null,null,saved.harvest_month,saved.pre_harvest_limit_pct,91000,saved.cash_needed_by,saved.cash_need_amount,saved.timing_by_month,saved.updated_at,expected,'[]'::jsonb); raise exception 'Concurrent target edit accepted'; exception when others then if position('MARKETING_PLAN_TARGETS_CHANGED' in sqlerrm)=0 then raise; end if; end;
  if (select storage_capacity_bushels from public.marketing_plan_settings where farm_id=farm and crop_year=2027) <> 90000 or (select notes from public.marketing_plan_targets where id=(expected->0->>'id')::uuid) = original_notes then raise exception 'Stale target refusal changed plan checks or overwrote the concurrent target'; end if;
  select * into saved from public.marketing_plan_settings where farm_id=farm and crop_year=2027;
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'updated_at',updated_at) order by id),'[]'::jsonb) into fresh from public.marketing_plan_targets where farm_id=farm and crop_year=2027 and commodity_id='corn_yellow';
  begin perform public.save_marketing_plan_and_targets(farm,2027,'corn_yellow',null,null,saved.harvest_month,saved.pre_harvest_limit_pct,91000,saved.cash_needed_by,saved.cash_need_amount,saved.timing_by_month,saved.updated_at,fresh,jsonb_build_array(added || jsonb_build_object('id',gen_random_uuid(),'target_month','2027-08-01','target_pct_of_production',70))); raise exception 'Over-capacity plan save succeeded'; exception when others then if position('cannot exceed 100' in sqlerrm)=0 then raise; end if; end;
  if (select storage_capacity_bushels from public.marketing_plan_settings where farm_id=farm and crop_year=2027) <> 90000 or (select count(*) from public.marketing_plan_targets where farm_id=farm and crop_year=2027 and commodity_id='corn_yellow') <> 3 then raise exception 'Rejected targets left settings or target rows partly saved'; end if;
  begin perform public.save_marketing_plan_and_targets('00000000-0000-4000-8000-000000000020',2027,'corn_yellow',null,null,10,35,90000,'2027-03-01',25000,'{}'::jsonb,null,'[]'::jsonb,'[]'::jsonb); raise exception 'Second farm write succeeded'; exception when others then if position('do not have permission' in sqlerrm)=0 then raise; end if; end;
end $atomic_test$;
reset role;
do $$ begin if (select marketing_active from public.crop_budgets where id='00000000-0000-4000-8000-000000000200') then raise exception 'cross-farm request modified another farmer budget'; end if; end $$;
'@ | docker exec -i $name psql -q -v ON_ERROR_STOP=1 -U postgres -d farmrx_disposable
  if ($LASTEXITCODE -ne 0) { throw 'Marketing budget migration behavior probe failed.' }
  $passed = $true
} finally { docker rm -f $name 2>$null | Out-Null }
if ($passed) { Write-Output 'PROBE disposable marketing budget migration: PASS' }
