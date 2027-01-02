insert into auth.users(id,email) values
  ('00000000-0000-4000-8000-000000000001','owner-one@example.test'),
  ('00000000-0000-4000-8000-000000000002','owner-two@example.test'),
  ('00000000-0000-4000-8000-000000000003','worker-private@example.test'),
  ('00000000-0000-4000-8000-000000000004','worker-financial@example.test');

begin;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-8000-000000000001"}',false);
select set_config('request.headers','{}',false);
insert into public.farms(name,created_by) values ('Elevator cost farm A','00000000-0000-4000-8000-000000000001') returning id as farm_a \gset elevator_
insert into public.entities(farm_id,name,entity_type) values (:'elevator_farm_a','Probe entity','llc');
commit;
begin;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-8000-000000000002"}',false);
select set_config('request.headers','{}',false);
insert into public.farms(name,created_by) values ('Elevator cost farm B','00000000-0000-4000-8000-000000000002') returning id as farm_b \gset elevator_
insert into public.entities(farm_id,name,entity_type) values (:'elevator_farm_b','Probe entity','llc');
commit;
select set_config('probe.elevator_farm_a', :'elevator_farm_a', false);
select set_config('probe.elevator_farm_b', :'elevator_farm_b', false);

set role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-8000-000000000001"}',false);
select set_config('request.headers',jsonb_build_object('x-farm-rx-expected-user-id','00000000-0000-4000-8000-000000000001','x-farm-rx-access-epochs',jsonb_build_object(:'elevator_farm_a',1)::text)::text,false);
insert into public.farm_memberships(farm_id,user_id,role,status,can_view_financials)
values (:'elevator_farm_a','00000000-0000-4000-8000-000000000003','worker','active',false),
       (:'elevator_farm_a','00000000-0000-4000-8000-000000000004','worker','active',true);
reset role;

set role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-8000-000000000001"}',false);
select set_config('request.headers',jsonb_build_object('x-farm-rx-expected-user-id','00000000-0000-4000-8000-000000000001','x-farm-rx-access-epochs',jsonb_build_object(:'elevator_farm_a',1)::text)::text,false);
do $$
declare
  saved jsonb;
  normalized timestamptz;
  farm_a uuid:=current_setting('probe.elevator_farm_a')::uuid;
  invalid_amount numeric;
begin
  saved:=public.save_grain_elevator_cost(farm_a,E'  HOME\t elevator\013',0.340125,null);
  if saved->>'elevator_key'<>'home elevator' or (saved->>'cost_per_bushel')::numeric<>0.340125 then raise exception 'first normalized elevator cost was not returned'; end if;
  normalized:=(saved->>'updated_at')::timestamptz;
  insert into public.cash_bids(farm_id,elevator,commodity_id,bid_date,cash_price,basis,delivery_start,delivery_end)
    values(farm_a,'Home elevator','corn_yellow','2027-07-06',5.35,null,'2027-10-01','2027-10-31');
  if not exists(select 1 from public.cash_bids where farm_id=farm_a and cash_price=5.35 and basis is null) then
    raise exception 'a missing basis did not stay unknown';
  end if;
  begin
    insert into public.cash_bids(farm_id,elevator,commodity_id,bid_date,cash_price,basis)
      values(farm_a,'Empty bid','corn_yellow','2027-07-06',null,null);
    raise exception 'empty bid was accepted';
  exception when check_violation then null;
  end;
  insert into public.grain_contracts(id,farm_id,crop_year,commodity_id,contract_type,buyer,bushels,cash_price,delivery_cost_per_bushel)
    values(gen_random_uuid(),farm_a,2027,'corn_yellow','forward_cash','Home elevator',20000,5.35,0.340125);
  begin
    insert into public.grain_contracts(id,farm_id,crop_year,commodity_id,contract_type,buyer,bushels,cash_price,delivery_cost_per_bushel)
      values(gen_random_uuid(),farm_a,2027,'corn_yellow','forward_cash','Home elevator',20000,5.35,-0.01);
    raise exception 'negative delivery cost was accepted';
  exception when check_violation then null;
  end;
  saved:=public.save_grain_elevator_cost(farm_a,'HOME ELEVATOR',0,normalized);
  if not exists(select 1 from public.grain_contracts where farm_id=farm_a and delivery_cost_per_bushel=0.340125) then
    raise exception 'changing elevator defaults changed the recorded sale cost';
  end if;
  if (saved->>'cost_per_bushel')::numeric<>0 then raise exception 'zero cost was rejected or changed'; end if;
  normalized:=(saved->>'updated_at')::timestamptz;
  saved:=public.save_grain_elevator_cost(farm_a,'home elevator',null,normalized);
  if saved->>'cost_per_bushel' is not null then raise exception 'nullable reset did not persist'; end if;

  begin
    perform public.save_grain_elevator_cost(farm_a,'HOME ELEVATOR',0,null);
    raise exception 'duplicate normalized elevator insert succeeded';
  exception when sqlstate 'PT409' then if sqlerrm<>'FARM_RX_ELEVATOR_COST_CHANGED' then raise; end if;
  end;
  begin
    perform public.save_grain_elevator_cost(farm_a,'home elevator',0,normalized);
    raise exception 'stale elevator cost update succeeded';
  exception when sqlstate 'PT409' then if sqlerrm<>'FARM_RX_ELEVATOR_COST_CHANGED' then raise; end if;
  end;
  begin
    perform public.save_grain_elevator_cost(farm_a,'missing elevator',0,clock_timestamp());
    raise exception 'missing elevator update succeeded';
  exception when sqlstate 'PT409' then if sqlerrm<>'FARM_RX_ELEVATOR_COST_CHANGED' then raise; end if;
  end;

  foreach invalid_amount in array array[-0.000001::numeric,'-Infinity'::numeric,'NaN'::numeric,'Infinity'::numeric,1000000::numeric,0.0000001::numeric] loop
    begin
      perform public.save_grain_elevator_cost(farm_a,'home elevator',invalid_amount,null);
      raise exception 'invalid elevator cost % succeeded',invalid_amount;
    exception when others then if sqlerrm not like 'Enter hauling and fees from $0%' then raise; end if;
    end;
  end loop;
  begin
    perform public.save_grain_elevator_cost(farm_a,repeat('a',201),null,null);
    raise exception 'overlong elevator key succeeded';
  exception when others then if sqlerrm not like 'Enter an elevator name%' then raise; end if;
  end;
  begin
    perform public.save_grain_elevator_cost(farm_a,E' \t\n\013 ',null,null);
    raise exception 'empty normalized elevator key succeeded';
  exception when others then if sqlerrm not like 'Enter an elevator name%' then raise; end if;
  end;

  saved:=public.save_grain_elevator_cost(farm_a,E'\013Valley\t Elevator\013',0.000001,null);
  if saved->>'elevator_key'<>'valley elevator' or (saved->>'cost_per_bushel')::numeric<>0.000001 then raise exception 'VT and tab normalization failed'; end if;
  saved:=public.save_grain_elevator_cost(farm_a,'VALLEY ELEVATOR',0.000002,(saved->>'updated_at')::timestamptz);
  if (saved->>'cost_per_bushel')::numeric<>0.000002 then raise exception 'normalized duplicate did not update one row'; end if;
end $$;
reset role;

do $$ begin
  if has_table_privilege('authenticated','public.grain_elevator_costs','insert')
    or has_table_privilege('authenticated','public.grain_elevator_costs','update')
    or has_table_privilege('authenticated','public.grain_elevator_costs','delete')
    or has_table_privilege('service_role','public.grain_elevator_costs','insert') then raise exception 'direct elevator cost mutation remains granted'; end if;
  if not has_function_privilege('authenticated','public.save_grain_elevator_cost(uuid,text,numeric,timestamp with time zone)','execute')
    or has_function_privilege('anon','public.save_grain_elevator_cost(uuid,text,numeric,timestamp with time zone)','execute')
    or has_function_privilege('service_role','public.save_grain_elevator_cost(uuid,text,numeric,timestamp with time zone)','execute') then raise exception 'elevator cost RPC grants do not match farm role policy'; end if;
end $$;

do $$
begin
  begin
    insert into public.grain_elevator_costs(farm_id,elevator_key,cost_per_bushel)
      values (current_setting('probe.elevator_farm_a')::uuid,E'valley\t elevator',0);
    raise exception 'noncanonical table elevator key succeeded';
  exception when check_violation then null;
  end;
  begin
    insert into public.grain_elevator_costs(farm_id,elevator_key,cost_per_bushel)
      values (current_setting('probe.elevator_farm_a')::uuid,'nan elevator','NaN'::numeric);
    raise exception 'nonfinite table elevator cost succeeded';
  exception when check_violation then null;
  end;
end $$;

set role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-8000-000000000003"}',false);
select set_config('request.headers',jsonb_build_object('x-farm-rx-expected-user-id','00000000-0000-4000-8000-000000000003','x-farm-rx-access-epochs',jsonb_build_object(:'elevator_farm_a',1)::text)::text,false);
do $$ declare farm_a uuid:=current_setting('probe.elevator_farm_a')::uuid; begin
  if exists(select 1 from public.grain_elevator_costs where farm_id=farm_a) then raise exception 'worker without financial access read elevator costs'; end if;
  begin perform public.save_grain_elevator_cost(farm_a,'private elevator',0,null); raise exception 'worker without financial access saved elevator cost'; exception when insufficient_privilege then null; end;
end $$;
reset role;

set role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-8000-000000000002"}',false);
select set_config('request.headers',jsonb_build_object('x-farm-rx-expected-user-id','00000000-0000-4000-8000-000000000002','x-farm-rx-access-epochs',jsonb_build_object(:'elevator_farm_b',1)::text)::text,false);
do $$ declare farm_a uuid:=current_setting('probe.elevator_farm_a')::uuid; begin
  if exists(select 1 from public.grain_elevator_costs where farm_id=farm_a) then raise exception 'second farm owner read first farm cost'; end if;
  if exists(select 1 from public.grain_contracts where farm_id=farm_a)
     or exists(select 1 from public.cash_bids where farm_id=farm_a) then raise exception 'cross-farm sale or quote read'; end if;
  begin perform public.save_grain_elevator_cost(farm_a,'private elevator',0,null); raise exception 'second farm owner wrote first farm cost'; exception when others then if sqlerrm<>'FARM_ACCESS_EPOCH_CHANGED' then raise; end if; end;
  perform public.save_grain_elevator_cost(current_setting('probe.elevator_farm_b')::uuid,'HOME ELEVATOR',0.55,null);
end $$;
reset role;

set role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-8000-000000000001"}',false);
select set_config('request.headers',jsonb_build_object('x-farm-rx-expected-user-id','00000000-0000-4000-8000-000000000001','x-farm-rx-access-epochs',jsonb_build_object(:'elevator_farm_a',1)::text)::text,false);
update public.farm_memberships set can_view_financials=false where farm_id=:'elevator_farm_a' and user_id='00000000-0000-4000-8000-000000000004';
update public.farm_memberships set can_view_financials=true where farm_id=:'elevator_farm_a' and user_id='00000000-0000-4000-8000-000000000004';
reset role;

set role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-8000-000000000004"}',false);
select set_config('request.headers',jsonb_build_object('x-farm-rx-expected-user-id','00000000-0000-4000-8000-000000000004','x-farm-rx-access-epochs',jsonb_build_object(:'elevator_farm_a',1)::text)::text,false);
do $$ declare farm_a uuid:=current_setting('probe.elevator_farm_a')::uuid; begin
  begin perform public.save_grain_elevator_cost(farm_a,'replay elevator',0.1,null); raise exception 'revoked client access epoch was replayed'; exception when others then if sqlerrm<>'FARM_ACCESS_EPOCH_CHANGED' then raise; end if; end;
end $$;
reset role;

do $$
declare farm_a uuid:=current_setting('probe.elevator_farm_a')::uuid; farm_b uuid:=current_setting('probe.elevator_farm_b')::uuid;
begin
  if (select count(*) from public.grain_elevator_costs where farm_id=farm_a and elevator_key='home elevator')<>1
    or (select cost_per_bushel from public.grain_elevator_costs where farm_id=farm_a and elevator_key='home elevator') is not null
    or (select cost_per_bushel from public.grain_elevator_costs where farm_id=farm_b and elevator_key='home elevator')<>0.55 then raise exception 'elevator costs crossed farms or reset history was lost'; end if;
end $$;
