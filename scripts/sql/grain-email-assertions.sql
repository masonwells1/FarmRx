-- Disposable Farm Rx backend assertions for grain email candidates and leases.
-- Run after all migrations on a fresh local database. No live project is used.
\set ON_ERROR_STOP on
begin;
\set OWN '''00000000-0000-4000-8000-00000000ea01'''
\set WRK '''00000000-0000-4000-8000-00000000ea02'''
\set EMPTY '''00000000-0000-4000-8000-00000000ea03'''
\set FRM '''00000000-0000-4000-8000-00000000ea10'''
\set NO_GRAIN '''00000000-0000-4000-8000-00000000ea11'''

insert into auth.users(id,email) values
  (:OWN,'grain-email-owner@example.test'),
  (:WRK,'grain-email-worker@example.test'),
  (:EMPTY,'grain-email-empty@example.test');
select set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',:OWN)::text,false);
insert into public.farms(id,name,created_by,time_zone) values
  (:FRM,'Grain Email Fixture',:OWN,'America/Chicago');
select set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',:EMPTY)::text,false);
insert into public.farms(id,name,created_by,time_zone) values
  (:NO_GRAIN,'Empty Email Fixture',:EMPTY,'America/Chicago');

select set_config('request.jwt.claims','{"role":"service_role"}',false);
insert into public.farm_memberships(farm_id,user_id,role,status,can_view_financials)
values (:FRM,:WRK,'worker','active',false);
update public.grain_email_delivery_config set enabled_after='2030-10-01 00:00:00+00' where singleton;

do $$
declare v_now timestamptz := '2030-10-02 18:00:00+00';
  v_today date := (v_now at time zone 'America/Chicago')::date;
begin
  insert into public.marketing_plan_targets
    (id,farm_id,crop_year,commodity_id,target_month,target_pct_of_production,target_price,deadline)
  values ('00000000-0000-4000-8000-00000000ea20','00000000-0000-4000-8000-00000000ea10',
    extract(year from v_today)::integer,'corn_yellow',date_trunc('month',v_today)::date,10,4.00,v_today);
  insert into public.cash_bids(id,farm_id,elevator,commodity_id,bid_date,basis,cash_price,notes)
  values ('00000000-0000-4000-8000-00000000ea30','00000000-0000-4000-8000-00000000ea10',
    'Fixture Elevator','corn_yellow',v_today,0,5.00,null),
    ('00000000-0000-4000-8000-00000000ea31','00000000-0000-4000-8000-00000000ea10',
    'Fixture Feed','corn_yellow',v_today,0,7.00,'[USDA MARS legacy]');
  insert into public.cash_bids(farm_id,elevator,commodity_id,bid_date,basis,cash_price,notes)
  values ('00000000-0000-4000-8000-00000000ea11','Fixture Feed','corn_yellow',v_today,0,9.00,
    '[USDA MARS legacy]');
  insert into public.production_estimates
    (farm_id,crop_year,commodity_id,aph_yield,expected_bushels,operating_entity_id,enterprise_label)
  values ('00000000-0000-4000-8000-00000000ea10',extract(year from v_today)::integer,
    'corn_yellow',100,100,null,null);
  insert into public.grain_contracts(farm_id,crop_year,commodity_id,contract_type,buyer,bushels,cash_price)
  values ('00000000-0000-4000-8000-00000000ea10',extract(year from v_today)::integer,
    'corn_yellow','forward_cash','Fixture Elevator',10,4.50);
  insert into public.usda_report_dates(id,report_name,report_date)
  values ('00000000-0000-4000-8000-00000000ea40','Fixture USDA Report',v_today);
  insert into public.marketing_alert_rules(id,farm_id,crop_year,commodity_id,rule_type,direction,threshold,remind_on)
  values ('00000000-0000-4000-8000-00000000ea21','00000000-0000-4000-8000-00000000ea10',
    extract(year from v_today)::integer,'corn_yellow','price_target','at_or_above',4.00,null),
    ('00000000-0000-4000-8000-00000000ea22','00000000-0000-4000-8000-00000000ea10',
    extract(year from v_today)::integer,'corn_yellow','pct_marketed_goal',null,50,null),
    ('00000000-0000-4000-8000-00000000ea23','00000000-0000-4000-8000-00000000ea10',
    extract(year from v_today)::integer,'corn_yellow','deadline',null,null,v_today);
  insert into public.alert_rule_states(rule_id,is_condition_true,fired_at)
  values ('00000000-0000-4000-8000-00000000ea21',true,v_now),
    ('00000000-0000-4000-8000-00000000ea22',true,v_now),
    ('00000000-0000-4000-8000-00000000ea23',true,v_now);
end;
$$;

do $$
declare v_now timestamptz := '2030-10-02 18:00:00+00'; v_today date;
  v_count integer; v_candidate record; v_first record; v_again record; v_expired record; v_key text;
begin
  v_today := (v_now at time zone 'America/Chicago')::date;
  if has_function_privilege('anon','public.grain_email_candidates(uuid,text,uuid,timestamp with time zone)','EXECUTE')
    then raise exception 'anonymous can call grain email candidates'; end if;
  if has_function_privilege('authenticated','public.claim_grain_email(uuid,text,uuid,bigint)','EXECUTE')
    then raise exception 'authenticated can claim email leases'; end if;
  if has_column_privilege('service_role','public.grain_email_deliveries','first_attempt_at','UPDATE')
    or not has_column_privilege('service_role','public.grain_email_deliveries','sent_at','UPDATE')
    then raise exception 'service must be able to confirm a receipt but not change the retry window'; end if;
  if not has_function_privilege('service_role','public.claim_grain_email(uuid,text,uuid,bigint)','EXECUTE')
    then raise exception 'service role cannot claim email leases'; end if;
  if (select relrowsecurity from pg_catalog.pg_class where oid='public.grain_email_deliveries'::regclass) is not true
    then raise exception 'email delivery ledger does not have RLS enabled'; end if;
  -- The cutover is migration time, not function deployment. The previous
  -- scheduler already records fired_at. A later sweep can read that transition.
  update public.alert_rule_states set fired_at='2030-09-30 23:59:59+00'
    where rule_id='00000000-0000-4000-8000-00000000ea21';
  if exists(select 1 from public.grain_email_candidates(null,'marketing_price_target',null,v_now))
    then raise exception 'pre-migration marketing activity was replayed'; end if;
  update public.alert_rule_states set fired_at='2030-10-01 00:00:01+00'
    where rule_id='00000000-0000-4000-8000-00000000ea21';
  if not exists(select 1 from public.grain_email_candidates(null,'marketing_price_target',null,v_now)
    where source_id='00000000-0000-4000-8000-00000000ea21')
    then raise exception 'a transition after migration but before function deployment was lost'; end if;
  update public.alert_rule_states set fired_at=v_now
    where rule_id='00000000-0000-4000-8000-00000000ea21';
  if not exists(select 1 from public.grain_email_candidates('00000000-0000-4000-8000-00000000ea10',null,null,v_now)
    where kind='target_deadline' and source_id='00000000-0000-4000-8000-00000000ea20'
      and event_key='deadline:00000000-0000-4000-8000-00000000ea20:'||v_today::text||':due')
    then raise exception 'the local-day plan deadline candidate or canonical key is missing'; end if;
  if not exists(select 1 from public.grain_email_candidates('00000000-0000-4000-8000-00000000ea10','usda_report',null,v_now)
    where source_id='00000000-0000-4000-8000-00000000ea40' and commodity_name is null)
    then raise exception 'the due USDA report candidate is missing'; end if;
  if exists(select 1 from public.grain_email_candidates('00000000-0000-4000-8000-00000000ea11','usda_report',null,v_now))
    then raise exception 'a farm without grain activity received a report candidate'; end if;
  if (select count(*) from public.grain_email_candidates('00000000-0000-4000-8000-00000000ea10','marketing_price_target',null,v_now)
       where source_id='00000000-0000-4000-8000-00000000ea21' and observation_id='00000000-0000-4000-8000-00000000ea31')<>1
    then raise exception 'a fired GL-2 price rule did not match the sweep selected feed bid'; end if;
  if (select count(*) from public.grain_email_candidates('00000000-0000-4000-8000-00000000ea10','marketing_pct_marketed_goal',null,v_now)
       where source_id='00000000-0000-4000-8000-00000000ea22' and marketed_pct=10)<>1
    then raise exception 'the enterprise-scoped percentage marketed rule was not returned'; end if;
  if not exists(select 1 from public.grain_email_candidates('00000000-0000-4000-8000-00000000ea10','marketing_deadline',null,v_now)
    where source_id='00000000-0000-4000-8000-00000000ea23')
    then raise exception 'the true marketing deadline transition was not returned'; end if;
  if extract(isodow from v_today) between 1 and 5 then
    if not exists(select 1 from public.grain_email_candidates('00000000-0000-4000-8000-00000000ea10','price_target',null,v_now)
      where source_id='00000000-0000-4000-8000-00000000ea20' and observation_id='00000000-0000-4000-8000-00000000ea30')
      then raise exception 'the fresh manual plan price candidate is missing on a weekday'; end if;
    if exists(select 1 from public.grain_email_candidates('00000000-0000-4000-8000-00000000ea10','price_target',null,v_now)
      where observation_id='00000000-0000-4000-8000-00000000ea31')
      then raise exception 'a higher legacy feed bid satisfied a plan price target'; end if;
  end if;
  select * into v_candidate from public.grain_email_candidates('00000000-0000-4000-8000-00000000ea10','marketing_price_target',null,v_now)
    where source_id='00000000-0000-4000-8000-00000000ea21';
  if v_candidate.event_key is null then raise exception 'marketing price candidate was absent'; end if;
  v_key:=v_candidate.event_key;
  select * into v_first from public.claim_grain_email(v_candidate.farm_id,v_key,v_candidate.owner_id,v_candidate.access_epoch);
  if v_first.delivery_id is null or v_first.lease_id is null then raise exception 'first lease was not claimed'; end if;
  if exists(select 1 from public.claim_grain_email(v_candidate.farm_id,v_key,v_candidate.owner_id,v_candidate.access_epoch))
    then raise exception 'a duplicate claim was returned before the lease expired'; end if;
  update public.grain_email_deliveries set pending_copy='{"subject":"example","text":"original","routing":"test"}', claimed_at=now()-interval '3 minutes'
    where id=v_first.delivery_id and lease=v_first.lease_id;
  select * into v_again from public.claim_grain_email(v_candidate.farm_id,v_key,v_candidate.owner_id,v_candidate.access_epoch);
  if v_again.delivery_id is distinct from v_first.delivery_id or v_again.lease_id is null
    or v_again.lease_id=v_first.lease_id then raise exception 'stale lease was not replaced with same delivery id'; end if;
  if v_again.pending_copy->>'text' is distinct from 'original' then raise exception 'retry lost the original copy'; end if;
  update public.grain_email_deliveries set sent_at=now(),pending_copy=null
    where id=v_again.delivery_id and lease=v_again.lease_id;
  if exists(select 1 from public.claim_grain_email(v_candidate.farm_id,v_key,v_candidate.owner_id,v_candidate.access_epoch))
    then raise exception 'a completed email was claimable twice'; end if;
  if exists(select 1 from public.grain_email_candidates(null,'marketing_price_target',null,v_now)
    where event_key=v_key) then raise exception 'a completed candidate was returned to the batch'; end if;
  -- A whole batch of completed reports must leave only the next unsent report.
  insert into public.usda_report_dates(report_name,report_date)
    select 'Batch report '||n, v_today from generate_series(1,21) n;
  insert into public.grain_email_deliveries(farm_id,event_key,owner_id,access_epoch,sent_at)
    select farm_id,event_key,owner_id,access_epoch,v_now from public.grain_email_candidates(null,'usda_report',null,v_now)
    where report_name like 'Batch report %';
  if (select count(*) from public.grain_email_candidates(null,'usda_report',null,v_now))<>1
    or not exists(select 1 from public.grain_email_candidates(null,'usda_report',null,v_now)
      where report_name='Fixture USDA Report')
    then raise exception 'completed emails crowded out a pending batch'; end if;
  select * into v_expired from public.claim_grain_email(v_candidate.farm_id,'changed-recipients',
    v_candidate.owner_id,v_candidate.access_epoch);
  update public.grain_email_deliveries set review_needed=true, claimed_at=now()-interval '3 minutes'
    where id=v_expired.delivery_id;
  if exists(select 1 from public.claim_grain_email(v_candidate.farm_id,'changed-recipients',
    v_candidate.owner_id,v_candidate.access_epoch)) then raise exception 'a held email was claimed'; end if;
  select * into v_expired from public.claim_grain_email(v_candidate.farm_id,'expired-fixture',
    v_candidate.owner_id,v_candidate.access_epoch);
  update public.grain_email_deliveries set first_attempt_at=now()-interval '23 hours 1 second',
    claimed_at=now()-interval '3 minutes' where id=v_expired.delivery_id and lease=v_expired.lease_id;
  if exists(select 1 from public.claim_grain_email(v_candidate.farm_id,'expired-fixture',
      v_candidate.owner_id,v_candidate.access_epoch))
    then raise exception 'ambiguous email was retried beyond provider deduplication'; end if;
  select count(*) into v_count from public.grain_email_candidates('00000000-0000-4000-8000-00000000ea10','marketing_price_target',null,v_now)
    where source_id='00000000-0000-4000-8000-00000000ea21';
  if v_count<>1 then raise exception 'farm-specific candidate query hid a claimed row needed for revalidation'; end if;
  if (select event_key from public.grain_email_candidates('00000000-0000-4000-8000-00000000ea10','marketing_price_target',null,v_now+interval '1 day')
      where source_id='00000000-0000-4000-8000-00000000ea21') is distinct from v_key
    then raise exception 'a still-true rule changed its key on the next day'; end if;
end;
$$;

select set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',:OWN)::text,false);
select set_config('request.headers',jsonb_build_object(
  'x-farm-rx-expected-user-id',:OWN,
  'x-farm-rx-access-epochs',jsonb_build_object(:FRM,(select access_epoch from public.farm_access_epochs
    where farm_id=:FRM and user_id=:OWN))::text)::text,false);
set role authenticated;
insert into public.grain_alert_settings(farm_id,alert_emails,recipient_owner_id,recipient_access_epoch)
values (:FRM,array['grower@example.test'],:WRK,999);
do $$
begin
  begin
    update public.grain_alert_settings set alert_emails=array['<office@example.test>']
      where farm_id='00000000-0000-4000-8000-00000000ea10';
    raise exception 'invalid copy recipient was accepted';
  exception when check_violation then null;
  end;
end;
$$;
reset role;
do $$
begin
  if not exists(select 1 from public.grain_alert_settings s join public.farm_access_epochs e
    on e.farm_id=s.farm_id and e.user_id=s.recipient_owner_id
    where s.farm_id='00000000-0000-4000-8000-00000000ea10'
      and s.recipient_owner_id='00000000-0000-4000-8000-00000000ea01'
      and s.recipient_access_epoch=e.access_epoch)
    then raise exception 'the owner recipient save did not overwrite caller-supplied owner and epoch'; end if;
end;
$$;

select set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',:WRK)::text,false);
select set_config('request.headers',jsonb_build_object(
  'x-farm-rx-expected-user-id',:WRK,
  'x-farm-rx-access-epochs',jsonb_build_object(:FRM,(select access_epoch from public.farm_access_epochs
    where farm_id=:FRM and user_id=:WRK))::text)::text,false);
set role authenticated;
do $$
declare v_count integer;
begin
  if not public.can_edit_farm('00000000-0000-4000-8000-00000000ea10')
    or public.can_read_private_financials('00000000-0000-4000-8000-00000000ea10')
    then raise exception 'worker fixture does not isolate financial recipient access'; end if;
  update public.grain_alert_settings set alert_emails=array['changed@example.test']
    where farm_id='00000000-0000-4000-8000-00000000ea10';
  get diagnostics v_count=row_count;
  if v_count<>0 then raise exception 'a non-financial worker changed alert recipients'; end if;
end;
$$;
reset role;

select set_config('request.jwt.claims','{"role":"service_role"}',false);
do $$
declare v_now timestamptz := '2030-10-02 18:00:00+00';
begin
  if not exists(select 1 from public.grain_email_candidates('00000000-0000-4000-8000-00000000ea10','marketing_price_target',null,v_now)
    where event_key like 'marketing-rule:00000000-0000-4000-8000-00000000ea21:%')
    then raise exception 'a true marketing condition changed its immutable fired-day key'; end if;
  if not exists(select 1 from public.grain_email_candidates('00000000-0000-4000-8000-00000000ea10','target_deadline',null,v_now)
    where approved_emails=array['grower@example.test'])
    then raise exception 'confirmed recipients missing at final check'; end if;
  if exists(select 1 from public.grain_email_candidates(null,null,null,v_now) where cardinality(approved_emails)>0)
    then raise exception 'scheduled batch received addresses before dispatch'; end if;
  -- A new delivery owner must not inherit copies approved by a different active owner.
  insert into auth.users(id,email) values ('00000000-0000-4000-8000-00000000ea00','second-owner@example.test');
  insert into public.farm_memberships(farm_id,user_id,role,status,can_view_financials)
    values ('00000000-0000-4000-8000-00000000ea10','00000000-0000-4000-8000-00000000ea00','owner','active',true);
  if not exists(select 1 from public.grain_email_candidates('00000000-0000-4000-8000-00000000ea10','target_deadline',null,v_now)
    where owner_id='00000000-0000-4000-8000-00000000ea00' and cardinality(approved_emails)=0)
    then raise exception 'another owner inherited approved recipients'; end if;
  update public.farm_memberships set status='revoked'
    where farm_id='00000000-0000-4000-8000-00000000ea10' and user_id='00000000-0000-4000-8000-00000000ea00';
  update public.farm_access_epochs set access_epoch=access_epoch+1
    where user_id='00000000-0000-4000-8000-00000000ea01';
  if exists(select 1 from public.grain_email_candidates('00000000-0000-4000-8000-00000000ea10',null,null,v_now)
    where cardinality(approved_emails)>0 or active_lease is not null)
    then raise exception 'stale recipients or leases survived an owner epoch change'; end if;
  raise notice 'GRAIN_EMAIL_DISPOSABLE_PASS';
end;
$$;
rollback;
