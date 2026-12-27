-- Disposable-backend assertions for migration 20261021170000 (grain pricing and delivery finance gate).
-- Runs after every migration on a fresh database, after the other assertion files; every id here is
-- distinct from theirs. Every failure raises; the last line prints GRAIN_FINANCE_GATE_DISPOSABLE_PASS.
--
-- What is proved: a worker who can edit the farm but cannot see its finances can neither finish a
-- contract's price nor record a delivery against it, and nothing changes when refused; a worker the
-- owner gave financial access to still can; a cash or purchase contract has no price leg to finish;
-- and a finished contract's stored cash price includes its premium exactly once.

\set ON_ERROR_STOP on
\set OWN '''00000000-0000-4000-8000-0000000fa001'''
\set WRK '''00000000-0000-4000-8000-0000000fa002'''
\set FIN '''00000000-0000-4000-8000-0000000fa003'''
\set FRM '''00000000-0000-4000-8000-0000000fa010'''
\set HTA '''00000000-0000-4000-8000-0000000fa020'''
\set BAS '''00000000-0000-4000-8000-0000000fa021'''
\set CSH '''00000000-0000-4000-8000-0000000fa022'''

insert into auth.users(id,email) values (:OWN,'gate-owner@example.test'),(:WRK,'gate-worker@example.test'),(:FIN,'gate-finance-worker@example.test');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-8000-0000000fa001"}',false);
insert into public.farms(id,name,created_by,time_zone) values (:FRM,'Finance Gate Farm',:OWN,'America/Chicago');

select set_config('request.jwt.claims','{"role":"service_role"}',false);
insert into public.farm_memberships(farm_id,user_id,role,status,can_view_financials)
values (:FRM,:WRK,'worker','active',false), (:FRM,:FIN,'worker','active',true);
-- An HTA with futures set and basis open, a basis contract with basis set and futures open (10¢ premium),
-- and a cash purchase contract.
insert into public.grain_contracts(id,farm_id,crop_year,commodity_id,contract_type,buyer,bushels,futures_price,premium_cents_per_bu)
values (:HTA,:FRM,2026,'corn_yellow','hta','Gate Elevator',10000,5.00,0);
insert into public.grain_contracts(id,farm_id,crop_year,commodity_id,contract_type,buyer,bushels,basis,premium_cents_per_bu)
values (:BAS,:FRM,2026,'corn_yellow','basis','Gate Elevator',10000,-0.30,10);
insert into public.grain_contracts(id,farm_id,crop_year,commodity_id,contract_type,buyer,bushels,cash_price)
values (:CSH,:FRM,2026,'corn_yellow','forward_cash','Gate Elevator',10000,4.75);

-- ------------------------------------------------- 1. a worker without financial access is refused
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-8000-0000000fa002"}',false);
select set_config('request.headers',jsonb_build_object('x-farm-rx-expected-user-id','00000000-0000-4000-8000-0000000fa002','x-farm-rx-access-epochs',jsonb_build_object('00000000-0000-4000-8000-0000000fa010',1)::text)::text,false);
set role authenticated;
do $$
declare v_failed boolean;
begin
  if not public.can_edit_farm('00000000-0000-4000-8000-0000000fa010')
    then raise exception 'the worker fixture cannot edit the farm at all; this assertion proves nothing'; end if;
  if public.can_read_private_financials('00000000-0000-4000-8000-0000000fa010')
    then raise exception 'the worker fixture has financial access; this assertion proves nothing'; end if;

  v_failed := false;
  begin perform public.finalize_contract_price_leg('00000000-0000-4000-8000-0000000fa010','00000000-0000-4000-8000-0000000fa020','basis',-0.25);
  exception when others then v_failed := true; end;
  if not v_failed then raise exception 'a worker without financial access finished a contract price'; end if;

  v_failed := false;
  begin perform public.record_grain_contract_delivery('00000000-0000-4000-8000-0000000fa010', jsonb_build_object('id','00000000-0000-4000-8000-0000000fa030','grain_contract_id','00000000-0000-4000-8000-0000000fa022','bushels',1000,'delivered_on','2026-11-02'));
  exception when others then v_failed := true; end;
  if not v_failed then raise exception 'a worker without financial access recorded a delivery'; end if;
end $$;
reset role;

select set_config('request.jwt.claims','{"role":"service_role"}',false);
do $$
begin
  if (select basis from public.grain_contracts where id='00000000-0000-4000-8000-0000000fa020') is not null
    then raise exception 'a refused worker still set the basis'; end if;
  if exists (select 1 from public.grain_contract_deliveries where grain_contract_id='00000000-0000-4000-8000-0000000fa022')
    then raise exception 'a refused worker still left a delivery'; end if;
end $$;

-- ------------------------------------------------- 2. a worker with financial access still can
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-8000-0000000fa003"}',false);
select set_config('request.headers',jsonb_build_object('x-farm-rx-expected-user-id','00000000-0000-4000-8000-0000000fa003','x-farm-rx-access-epochs',jsonb_build_object('00000000-0000-4000-8000-0000000fa010',1)::text)::text,false);
set role authenticated;
do $$
declare v_failed boolean; v_row jsonb;
begin
  v_row := public.finalize_contract_price_leg('00000000-0000-4000-8000-0000000fa010','00000000-0000-4000-8000-0000000fa020','basis',-0.25);
  if (v_row->>'cash_price')::numeric <> 4.75 then raise exception 'HTA $5.00 - $0.25 should store $4.75, got %', v_row->>'cash_price'; end if;

  -- The premium is in the stored cash price once: $5.00 - $0.30 + 10¢ = $4.80.
  v_row := public.finalize_contract_price_leg('00000000-0000-4000-8000-0000000fa010','00000000-0000-4000-8000-0000000fa021','futures_price',5.00);
  if (v_row->>'cash_price')::numeric <> 4.80 then raise exception 'basis $5.00 - $0.30 + 10¢ should store $4.80, got %', v_row->>'cash_price'; end if;

  v_row := public.record_grain_contract_delivery('00000000-0000-4000-8000-0000000fa010', jsonb_build_object('id','00000000-0000-4000-8000-0000000fa031','grain_contract_id','00000000-0000-4000-8000-0000000fa022','bushels',1000,'delivered_on','2026-11-02'));
  if (v_row->>'bushels')::numeric <> 1000 then raise exception 'a financial worker could not record a delivery'; end if;

  -- ------------------------------------------------- 3. a cash or purchase contract has no leg to finish
  v_failed := false;
  begin perform public.finalize_contract_price_leg('00000000-0000-4000-8000-0000000fa010','00000000-0000-4000-8000-0000000fa022','basis',-0.20);
  exception when others then v_failed := true; end;
  if not v_failed then raise exception 'a forward cash contract had a price leg finalized'; end if;
end $$;
reset role;

-- The fixtures below reuse the owner, financial worker and delivered cash contract from the gate above.
select set_config('request.jwt.claims','{"role":"service_role"}',false);
insert into public.production_estimates(farm_id,crop_year,commodity_id,aph_yield,expected_bushels,actual_bushels,drives_math)
values (:FRM,2025,'corn_yellow',170,0,3125.25,'actual');
insert into public.grain_contracts(id,farm_id,crop_year,commodity_id,contract_type,buyer,bushels,futures_price,futures_month,premium_cents_per_bu)
values ('00000000-0000-4000-8000-0000000fa040',:FRM,2026,'corn_yellow','hta','Amendment Elevator',10000,5,'2026-12-01',10);

select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-8000-0000000fa002"}',false);
select set_config('request.headers',jsonb_build_object('x-farm-rx-expected-user-id',:WRK,'x-farm-rx-access-epochs',jsonb_build_object(:FRM,1)::text)::text,false);
set role authenticated;
do $$
begin
  begin
    perform public.amend_grain_contract('00000000-0000-4000-8000-0000000fa010','00000000-0000-4000-8000-0000000fa040',now(),'{}');
    raise exception 'a worker could make a private amendment';
  exception when others then if sqlerrm <> 'financial edit access required' then raise; end if; end;
end $$;
reset role;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-8000-0000000fa003"}',false);
select set_config('request.headers',jsonb_build_object('x-farm-rx-expected-user-id',:FIN,'x-farm-rx-access-epochs',jsonb_build_object(:FRM,1)::text)::text,false);
set role authenticated;
do $$
declare
  farm uuid := '00000000-0000-4000-8000-0000000fa010';
  ticket uuid := '00000000-0000-4000-8000-0000000fa040';
  sold uuid := '00000000-0000-4000-8000-0000000fa022';
  stamp timestamptz;
  reply jsonb;
  piece jsonb := jsonb_build_object('id', gen_random_uuid(), 'kind','price','bushels',2000,'value',-0.30,'reason','first allocation');
begin
  if has_table_privilege('authenticated','public.grain_contracts','UPDATE') then raise exception 'cannot give direct contract updates to clients'; end if;
  select updated_at into strict stamp from public.grain_contracts where id=ticket;
  begin
    perform public.amend_grain_contract(farm,ticket,stamp,jsonb_build_object(
      'id',gen_random_uuid(),'kind','correct','crop_year',2025.5,'value',null,'reason','invalid year'));
    raise exception 'rounded invalid harvest year';
  exception when others then if sqlerrm <> 'invalid harvest year' then raise; end if; end;
  begin
    perform public.amend_grain_contract(farm,ticket,stamp,jsonb_build_object(
      'id',gen_random_uuid(),'kind','roll','month','2027-03-01','spread',0.15,'fee_cents',1.5,'reason','invalid fee'));
    raise exception 'rounded invalid fee';
  exception when others then if sqlerrm <> 'invalid roll fee' then raise; end if; end;
  reply := public.amend_grain_contract(farm,ticket,stamp,piece);
  if (reply->>'cash_price') is not null or (reply->'marketing_history'->0->>'price')::numeric <> 4.8 then raise exception 'first price piece wrong'; end if;
  if public.amend_grain_contract(farm,ticket,stamp,piece) <> reply then raise exception 'retry changed price'; end if;
  begin
    perform public.amend_grain_contract(farm,ticket,stamp,piece || '{"bushels":100}');
    raise exception 'receipt accepted changed terms';
  exception when others then if sqlerrm <> 'this receipt has already been used' then raise; end if; end;
  stamp := (reply->>'updated_at')::timestamptz;
  begin
    perform public.amend_grain_contract(farm,ticket,stamp,piece || jsonb_build_object('id',gen_random_uuid(),'bushels',8000.01));
    raise exception 'priced more than contracted';
  exception when others then if sqlerrm <> 'check remaining bushels' then raise; end if; end;
  begin
    perform public.finalize_contract_price_leg(farm,ticket,'basis',-0.1);
    raise exception 'legacy price action overwrote partial pricing';
  exception when others then if sqlerrm <> 'use an amendment for a contract with price history' then raise; end if; end;
  reply := public.amend_grain_contract(farm,ticket,stamp,jsonb_build_object(
    'id',gen_random_uuid(),'kind','roll','month','2027-03-01','spread',0.15,'fee_cents',4500,'reason','roll balance'));
  reply := public.amend_grain_contract(farm,ticket,(reply->>'updated_at')::timestamptz,
    piece || jsonb_build_object('id',gen_random_uuid(),'bushels',8000,'value',-0.25));
  if (reply->>'cash_price')::numeric <> 4.96 or (reply->>'fee_cents')::numeric <> 4500
     or (reply->>'bushels')::numeric <> 10000 or jsonb_array_length(reply->'marketing_history') <> 3
     then raise exception 'rolled balance or weighted price wrong'; end if;
  select updated_at into strict stamp from public.grain_contracts where id=sold;
  reply := public.amend_grain_contract(farm,sold,stamp,jsonb_build_object(
    'id',gen_random_uuid(),'kind','correct','crop_year',2026,'value',4.55,'reason','replacement invoice'));
  if (reply->>'cash_price')::numeric <> 4.55 or (reply->'marketing_history'->0->'before'->>'cash_price')::numeric <> 4.75
    or (select sum(bushels) from public.grain_contract_deliveries where grain_contract_id=sold) is distinct from 1000
    then raise exception 'post-delivery correction changed delivery or lost original'; end if;
  reply := public.amend_grain_contract(farm,sold,(reply->>'updated_at')::timestamptz,jsonb_build_object(
    'id',gen_random_uuid(),'kind','correct','crop_year',2025,'sale_date','2026-03-11','value',null,'reason','move to old harvest'));
  if reply->>'sale_date' is distinct from '2026-03-11' or (reply->>'crop_year')::integer <> 2025 or (reply->>'cash_price')::numeric <> 4.55
    or (select sum(bushels) from public.grain_contract_deliveries where grain_contract_id=sold) is distinct from 1000
    then raise exception 'corrected year must retain delivered contract and price'; end if;
  reply := public.amend_grain_contract(farm,sold,(reply->>'updated_at')::timestamptz,jsonb_build_object(
    'id',gen_random_uuid(),'kind','correct','crop_year',2025,'sale_date',null,'value',null,'reason','sale date is unknown'));
  if reply->>'sale_date' is not null or reply->'marketing_history'->-1->'before'->>'sale_date' is distinct from '2026-03-11'
    then raise exception 'clearing a date lost its history'; end if;
  -- Legacy rows and pre-migration clients may omit the extended terms, but never the cash price on a plain sale.
  begin
    insert into public.grain_contracts(farm_id,crop_year,commodity_id,contract_type,buyer,bushels)
    values(farm,2026,'corn_yellow','forward_cash','No price',500);
    raise exception 'ordinary purchase contract missing price';
  exception when check_violation then null; end;
  insert into public.grain_contracts(farm_id,crop_year,commodity_id,contract_type,buyer,bushels,marketing_type)
    values(farm,2026,'corn_yellow','forward_cash','Delayed buyer',500,'delayed_price')
    returning id,updated_at into ticket,stamp;
  reply := public.amend_grain_contract(farm,ticket,stamp,piece || jsonb_build_object('id',gen_random_uuid(),'value',4.7525,'bushels',500));
  if (reply->>'cash_price')::numeric is distinct from 4.7525 then raise exception 'delayed pricing lost precision'; end if;

end $$;
reset role;

select set_config('request.headers','',false);
select set_config('request.jwt.claims','',false);
-- The disposable Storage stand-in starts with no client grants. Model the API's baseline
-- table access here, keeping the actual bucket policies and row security in force.
alter table storage.objects add column if not exists metadata jsonb;
grant usage on schema storage to authenticated;
grant select, insert, delete on storage.objects to authenticated;

-- ------------------------------------------------- 4. contract terms and price truth (20261227010000)
\set DP '''00000000-0000-4000-8000-0000000fb020'''
\set MIN '''00000000-0000-4000-8000-0000000fb021'''
\set DEF '''00000000-0000-4000-8000-0000000fb022'''
\set DOC '''00000000-0000-4000-8000-0000000fb025'''
\set DOC2 '''00000000-0000-4000-8000-0000000fb026'''

select set_config('request.jwt.claims','{"role":"service_role"}',false);
insert into public.grain_contracts(id,farm_id,crop_year,commodity_id,contract_type,buyer,bushels,cash_price,
  sale_date,futures_month,pricing_deadline,delivery_location,fee_cents,marketing_type,minimum_price,
  deferred_payment_date,landlord_name,landlord_share_pct)
values
  (:DP,:FRM,2026,'corn_yellow','forward_cash','Gate Elevator',12000,null,'2026-07-13','2026-12-01','2026-11-15','Olney',125,'delayed_price',null,null,'Landlord A',25),
  (:MIN,:FRM,2026,'corn_yellow','forward_cash','Gate Elevator',8000,null,'2026-07-13','2026-12-01',null,'Olney',0,'minimum_price',3.75,null,null,null),
  (:DEF,:FRM,2026,'corn_yellow','forward_cash','Gate Elevator',4000,4.50,'2026-07-13',null,null,'Olney',0,'deferred_payment',null,'2027-01-15',null,null);

do $$
declare v_failed boolean;
begin
  if not exists (select 1 from public.grain_contracts where id='00000000-0000-4000-8000-0000000fb020'
      and cash_price is null and marketing_type='delayed_price' and sale_date='2026-07-13'
      and futures_month='2026-12-01' and pricing_deadline='2026-11-15' and fee_cents=125
      and landlord_name='Landlord A' and landlord_share_pct=25)
    then raise exception 'the unpriced delayed-price contract or its optional terms were not retained'; end if;
  if not exists (select 1 from public.grain_contracts where id='00000000-0000-4000-8000-0000000fb021'
      and cash_price is null and marketing_type='minimum_price' and minimum_price=3.75 and bushels=8000)
    then raise exception 'the unpriced minimum-price contract or gross bushels were not retained'; end if;
  if not exists (select 1 from public.grain_contracts where id='00000000-0000-4000-8000-0000000fb022'
      and cash_price=4.50 and marketing_type='deferred_payment' and deferred_payment_date='2027-01-15')
    then raise exception 'the priced deferred-payment terms were not retained'; end if;

  v_failed := false;
  begin
    insert into public.grain_contracts(id,farm_id,crop_year,commodity_id,contract_type,buyer,bushels,cash_price)
    values ('00000000-0000-4000-8000-0000000fb023','00000000-0000-4000-8000-0000000fa010',2026,'corn_yellow','forward_cash','Gate Elevator',1000,null);
  exception when check_violation then v_failed := true; end;
  if not v_failed then raise exception 'an ordinary unpriced forward cash contract passed the price check'; end if;

  v_failed := false;
  begin
    insert into public.grain_contracts(id,farm_id,crop_year,commodity_id,contract_type,buyer,bushels,cash_price,marketing_type,minimum_price)
    values ('00000000-0000-4000-8000-0000000fb024','00000000-0000-4000-8000-0000000fa010',2026,'corn_yellow','forward_cash','Gate Elevator',1000,null,'minimum_price',null);
  exception when check_violation then v_failed := true; end;
  if not v_failed then raise exception 'an unpriced minimum-price contract without its floor passed validation'; end if;
end $$;

-- ------------------------------------------------- 5. document metadata, private access, and storage linkage
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-8000-0000000fa001"}',false);
select set_config('request.headers',jsonb_build_object('x-farm-rx-expected-user-id','00000000-0000-4000-8000-0000000fa001','x-farm-rx-access-epochs',jsonb_build_object('00000000-0000-4000-8000-0000000fa010',1)::text)::text,false);
set role authenticated;
-- Apply the written floor to each pricing lot, including the premium, before deductions.
do $$
declare
  farm uuid := '00000000-0000-4000-8000-0000000fa010';
  contract uuid := '00000000-0000-4000-8000-0000000fb021';
  stamp timestamptz;
  piece jsonb := jsonb_build_object('id',gen_random_uuid(),'kind','price','bushels',100,'value',3.50,'reason','price lot');
begin
  select updated_at into strict stamp from public.grain_contracts where id=contract;
  begin
    perform public.amend_grain_contract(farm,contract,stamp,piece);
    raise exception 'accepted a partial price below the minimum';
  exception when others then if sqlerrm <> 'cash price including premium is below the contract minimum' then raise; end if; end;
  perform public.amend_grain_contract(farm,contract,stamp,piece || '{"value":3.75}');
end $$;

-- Locked offer terms win over stale form values. A retry returns the same contract.
do $$
declare
  offer_id uuid := gen_random_uuid();
  next_month date := (date_trunc('month',current_date) + interval '1 month')::date;
  draft jsonb := '{"buyer":"Gate Elevator","contract_type":"forward_cash","bushels":12000,"cash_price":4.75}';
  changed jsonb;
  filled jsonb;
  revision timestamptz;
begin
  insert into public.firm_offers(id,farm_id,crop_year,commodity_id,buyer,offer_type,bushels,price,contract_month)
    values (offer_id,'00000000-0000-4000-8000-0000000fa010',2026,'corn_yellow','Gate Elevator','cash',12000,4.75,to_char(next_month,'YYYY-MM')) returning updated_at into revision;
  draft := draft || jsonb_build_object('delivery_start',next_month);
  for changed in select value from jsonb_array_elements('[{"buyer":"Other"},{"bushels":1},{"contract_type":"hta"},{"cash_price":5},{"bushels":6000,"offered_bushels":12000,"expected_offer_updated_at":"2025-01-01"}]') loop
    begin
      perform public.fill_firm_offer(offer_id, draft || changed, current_date);
      raise exception 'accepted mismatched offer terms %', changed;
    exception when others then if sqlerrm <> 'contract terms do not match the saved firm offer' then raise; end if; end;
  end loop;
  filled := public.fill_firm_offer(offer_id,draft,current_date);
  if filled->'offer'->>'status' is distinct from 'filled'
    or (filled->'contract'->>'bushels')::numeric is distinct from 12000
    or (filled->'contract'->>'sale_date')::date is distinct from current_date
    or (filled->'contract'->>'delivery_start')::date is distinct from next_month
    or filled is distinct from public.fill_firm_offer(offer_id,draft,current_date)
  then raise exception 'wrong firm offer terms or duplicate fill'; end if;
  offer_id := gen_random_uuid();
  insert into public.firm_offers(id,farm_id,crop_year,commodity_id,buyer,offer_type,bushels,price)
    values (offer_id,'00000000-0000-4000-8000-0000000fa010',2026,'corn_yellow','Gate Elevator','hta',12000,5)
    returning updated_at into revision;
  filled := public.fill_firm_offer(offer_id,jsonb_build_object('buyer','Gate Elevator','contract_type','hta',
    'bushels',6000,'offered_bushels',12000,'expected_offer_updated_at',revision,'futures_price',5,'fee_cents',125),current_date);
  if (filled->'contract'->>'bushels')::numeric is distinct from 6000
    or (filled->'contract'->>'fee_cents')::integer is distinct from 125
    or (filled->'contract'->>'futures_price')::numeric is distinct from 5
  then raise exception 'valid partial HTA fill lost its terms'; end if;
end $$;

insert into public.grain_contract_attachments(id,farm_id,grain_contract_id,object_path,file_name,content_type,size_bytes)
values (:DOC,:FRM,:DP,'00000000-0000-4000-8000-0000000fa010/00000000-0000-4000-8000-0000000fb020/00000000-0000-4000-8000-0000000fb025.pdf','signed-contract.pdf','application/pdf',100)
returning id;
-- The reservation exists before the object; an authorized retry can safely remove or finish it.
do $$
declare v_failed boolean := false;
begin
  if (select upload_state from public.grain_contract_attachments where id='00000000-0000-4000-8000-0000000fb025') <> 'uploading'
    then raise exception 'new attachment did not start as a reservation'; end if;
  begin
    update public.grain_contract_attachments set upload_state='ready' where id='00000000-0000-4000-8000-0000000fb025';
    raise exception 'published a contract without its file';
  exception when others then if sqlerrm <> 'invalid contract document transition or missing upload' then raise; end if; end;
  insert into storage.objects(bucket_id,name,owner,metadata)
  values ('farm-rx-grain-contracts','00000000-0000-4000-8000-0000000fa010/00000000-0000-4000-8000-0000000fb020/00000000-0000-4000-8000-0000000fb025.pdf','00000000-0000-4000-8000-0000000fa001','{"mimetype":"application/pdf","size":100}'::jsonb);
  if (select count(*) from storage.objects where bucket_id='farm-rx-grain-contracts' and name='00000000-0000-4000-8000-0000000fa010/00000000-0000-4000-8000-0000000fb020/00000000-0000-4000-8000-0000000fb025.pdf')<>1
    then raise exception 'authorized cleanup could not select its reserved upload object'; end if;
  begin
    insert into storage.objects(bucket_id,name,owner,metadata)
    values ('farm-rx-grain-contracts','00000000-0000-4000-8000-0000000fa010/00000000-0000-4000-8000-0000000fb020/00000000-0000-4000-8000-0000000fb026.pdf','00000000-0000-4000-8000-0000000fa001','{"mimetype":"application/pdf","size":100}'::jsonb);
  exception when insufficient_privilege then v_failed := true; end;
  if not v_failed then raise exception 'storage accepted an object without its exact upload reservation'; end if;
  update public.grain_contract_attachments set upload_state='ready' where id='00000000-0000-4000-8000-0000000fb025';
end $$;
do $$
begin
  if (select count(*) from public.grain_contract_attachments where id='00000000-0000-4000-8000-0000000fb025')<>1
    then raise exception 'the farm owner could not read private contract document metadata'; end if;
  if (select count(*) from storage.objects where bucket_id='farm-rx-grain-contracts' and name='00000000-0000-4000-8000-0000000fa010/00000000-0000-4000-8000-0000000fb020/00000000-0000-4000-8000-0000000fb025.pdf')<>1
    then raise exception 'the linked storage object was not readable by its authorized farm owner'; end if;
  if (select count(*) from storage.objects where bucket_id='farm-rx-grain-contracts' and name='00000000-0000-4000-8000-0000000fa010/00000000-0000-4000-8000-0000000fb020/00000000-0000-4000-8000-0000000fb026.pdf')<>0
    then raise exception 'a storage object without contract metadata was readable'; end if;
end $$;

-- A farmer without financial access can neither read the attachment metadata/object nor attach a second file.
reset role;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-8000-0000000fa002"}',false);
select set_config('request.headers',jsonb_build_object('x-farm-rx-expected-user-id','00000000-0000-4000-8000-0000000fa002','x-farm-rx-access-epochs',jsonb_build_object('00000000-0000-4000-8000-0000000fa010',1)::text)::text,false);
set role authenticated;
do $$
declare v_failed boolean;
begin
  if (select count(*) from public.grain_contract_attachments where id='00000000-0000-4000-8000-0000000fb025')<>0
    then raise exception 'a worker without financial access read private contract metadata'; end if;
  if (select count(*) from storage.objects where bucket_id='farm-rx-grain-contracts' and name='00000000-0000-4000-8000-0000000fa010/00000000-0000-4000-8000-0000000fb020/00000000-0000-4000-8000-0000000fb025.pdf')<>0
    then raise exception 'a worker without financial access read a private storage object'; end if;
  v_failed := false;
  begin
    insert into public.grain_contract_attachments(id,farm_id,grain_contract_id,object_path,file_name,content_type,size_bytes)
    values ('00000000-0000-4000-8000-0000000fb026','00000000-0000-4000-8000-0000000fa010','00000000-0000-4000-8000-0000000fb021','00000000-0000-4000-8000-0000000fa010/00000000-0000-4000-8000-0000000fb021/00000000-0000-4000-8000-0000000fb026.png','floor.png','image/png',100);
  exception when insufficient_privilege then v_failed := true; end;
  if not v_failed then raise exception 'a worker without financial access attached a private contract document'; end if;
end $$;

-- A financial worker may read, but cannot access an object linked under a different contract path.
reset role;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-8000-0000000fa003"}',false);
select set_config('request.headers',jsonb_build_object('x-farm-rx-expected-user-id','00000000-0000-4000-8000-0000000fa003','x-farm-rx-access-epochs',jsonb_build_object('00000000-0000-4000-8000-0000000fa010',1)::text)::text,false);
set role authenticated;
do $$
begin
  if (select count(*) from public.grain_contract_attachments where id='00000000-0000-4000-8000-0000000fb025')<>1
    then raise exception 'a financial worker could not read private contract metadata'; end if;
  if not public.request_has_farm_access_epoch('00000000-0000-4000-8000-0000000fa010')
    then raise exception 'a current farm access epoch was refused'; end if;
end $$;

-- Storage and metadata writes both reject a stale epoch even when membership and financial access remain active.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-8000-0000000fa003"}',false);
select set_config('request.headers',jsonb_build_object('x-farm-rx-expected-user-id','00000000-0000-4000-8000-0000000fa003','x-farm-rx-access-epochs',jsonb_build_object('00000000-0000-4000-8000-0000000fa010',0)::text)::text,false);
do $$
declare v_failed boolean;
begin
  if public.request_has_farm_access_epoch('00000000-0000-4000-8000-0000000fa010')
    then raise exception 'a stale farm access epoch was accepted'; end if;
  v_failed := false;
  begin
    insert into public.grain_contract_attachments(id,farm_id,grain_contract_id,object_path,file_name,content_type,size_bytes)
    values ('00000000-0000-4000-8000-0000000fb026','00000000-0000-4000-8000-0000000fa010','00000000-0000-4000-8000-0000000fb021','00000000-0000-4000-8000-0000000fa010/00000000-0000-4000-8000-0000000fb021/00000000-0000-4000-8000-0000000fb026.png','floor.png','image/png',100);
  exception when others then v_failed := true; end;
  if not v_failed then raise exception 'a stale epoch wrote contract attachment metadata'; end if;
  v_failed := false;
  begin
    insert into storage.objects(bucket_id,name,owner,metadata)
    values ('farm-rx-grain-contracts','00000000-0000-4000-8000-0000000fa010/00000000-0000-4000-8000-0000000fb021/00000000-0000-4000-8000-0000000fb026.png','00000000-0000-4000-8000-0000000fa003','{"mimetype":"image/png","size":100}'::jsonb);
  exception when others then v_failed := true; end;
  if not v_failed then raise exception 'a stale epoch wrote a contract storage object'; end if;
end $$;
reset role;
-- Removal is tombstoned before deleting the object. A retry can observe this row and safely finish,
-- while the application offers no signed link for the removing state.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-8000-0000000fa001"}',false);
select set_config('request.headers',jsonb_build_object('x-farm-rx-expected-user-id','00000000-0000-4000-8000-0000000fa001','x-farm-rx-access-epochs',jsonb_build_object('00000000-0000-4000-8000-0000000fa010',1)::text)::text,false);
set role authenticated;
update public.grain_contract_attachments set upload_state='removing' where id='00000000-0000-4000-8000-0000000fb025';
do $$
begin
  if (select count(*) from storage.objects where bucket_id='farm-rx-grain-contracts' and name='00000000-0000-4000-8000-0000000fa010/00000000-0000-4000-8000-0000000fb020/00000000-0000-4000-8000-0000000fb025.pdf')<>1
    then raise exception 'authorized removal could not select its object after the removal marker'; end if;
end $$;
delete from storage.objects where bucket_id='farm-rx-grain-contracts' and name='00000000-0000-4000-8000-0000000fa010/00000000-0000-4000-8000-0000000fb020/00000000-0000-4000-8000-0000000fb025.pdf';
do $$
begin
  if (select count(*) from public.grain_contract_attachments where id='00000000-0000-4000-8000-0000000fb025' and upload_state='removing')<>1
    then raise exception 'interrupted removal did not retain a retryable tombstone'; end if;
  if (select count(*) from storage.objects where bucket_id='farm-rx-grain-contracts' and name='00000000-0000-4000-8000-0000000fa010/00000000-0000-4000-8000-0000000fb020/00000000-0000-4000-8000-0000000fb025.pdf')<>0
    then raise exception 'removal tombstone still exposed its deleted object'; end if;
end $$;
delete from public.grain_contract_attachments where id='00000000-0000-4000-8000-0000000fb025' and upload_state='removing';
reset role;
select set_config('request.headers','',false);
select set_config('request.jwt.claims','',false);
select 'GRAIN_CONTRACT_DETAILS_DISPOSABLE_PASS' as result;
select 'GRAIN_FINANCE_GATE_DISPOSABLE_PASS' as result;
