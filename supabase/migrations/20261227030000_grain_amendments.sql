-- A contract is still one commitment. Its immutable price pieces never create extra delivery obligations.
alter table public.grain_contracts add column marketing_history jsonb not null default '[]'::jsonb
  check (jsonb_typeof(marketing_history) = 'array');

create function public.guard_grain_amendments() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' then
    if new.marketing_history <> '[]'::jsonb then raise exception 'record amendments after saving the contract'; end if;
    return new;
  end if;
  if old.marketing_history <> '[]'::jsonb and tg_op = 'DELETE' then
    raise exception 'keep this amended contract for its pricing history';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  if new.marketing_history is distinct from old.marketing_history then
    -- The invoker must be the amendment function's owner, appending exactly one verified receipt.
    if current_user <> pg_get_userbyid((select proowner from pg_proc where oid =
          'public.amend_grain_contract(uuid,uuid,timestamptz,jsonb)'::regprocedure))
      or current_setting('farmrx.amending_contract_id',true) is distinct from old.id::text
      or (new.marketing_history - (-1)) is distinct from old.marketing_history
      or new.bushels is distinct from old.bushels then
      raise exception 'only an amendment can append contract history';
    end if;
    return new;
  end if;
  if old.marketing_history <> '[]'::jsonb
      and (old.bushels,old.futures_price,old.basis,old.cash_price,old.crop_year,old.futures_month,old.fee_cents,old.premium_cents_per_bu)
      is distinct from (new.bushels,new.futures_price,new.basis,new.cash_price,new.crop_year,new.futures_month,new.fee_cents,new.premium_cents_per_bu) then
    raise exception 'use an amendment for a contract with price history';
  end if;
  return new;
end $$;
create trigger grain_amendment_guard before insert or update or delete on public.grain_contracts
  for each row execute function public.guard_grain_amendments();

-- Only this action appends history. GL-3 removed direct updates. Keep the original epoch and price locks.
create function public.amend_grain_contract(p_farm_id uuid,p_contract_id uuid,p_expected timestamptz,p_request jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  c public.grain_contracts%rowtype;
  original jsonb;
  k text := p_request->>'kind';
  receipt uuid := (p_request->>'id')::uuid;
  h jsonb;
  qty numeric := 0;
  gross numeric := 0;
  bu numeric;
  val numeric;
  price numeric;
  spread numeric;
  fee bigint;
  yr integer;
  open_price boolean;
  premium numeric;
begin
  if auth.uid() is null or public.request_uses_service_role() or not public.can_edit_farm(p_farm_id) or not public.can_read_private_financials(p_farm_id)
    then raise exception 'financial edit access required'; end if;
  perform public.assert_current_farm_access_epoch(p_farm_id);
  if receipt is null or k is null or k not in ('price','roll','correct')
     or jsonb_typeof(p_request->'reason') is distinct from 'string'
     or length(btrim(p_request->>'reason')) not between 1 and 400 or length(p_request::text) > 2000
    then raise exception 'give a reason and a valid change'; end if;
  select * into c from public.grain_contracts where farm_id=p_farm_id and id=p_contract_id for update;
  if not found then raise exception 'contract unavailable'; end if;
  for h in select value from jsonb_array_elements(c.marketing_history) loop
    if (h->'request'->>'id')::uuid = receipt then
      if h->'request' = p_request and h->>'by' = auth.uid()::text then return to_jsonb(c); end if;
      raise exception 'this receipt has already been used';
    end if;
    if h->'request'->>'kind' = 'price' then
      qty := qty + (h->'request'->>'bushels')::numeric;
      gross := gross + (h->'request'->>'bushels')::numeric * (h->>'price')::numeric;
    end if;
  end loop;
  if p_expected is distinct from c.updated_at then raise exception 'contract changed, reload first'; end if;
  original := jsonb_build_object('crop_year',c.crop_year,'futures_price',c.futures_price,'basis',c.basis,
    'cash_price',c.cash_price,'sale_date',c.sale_date,'futures_month',c.futures_month,'fee_cents',c.fee_cents);
  premium := c.premium_cents_per_bu / 100;
  open_price := case c.contract_type when 'hta' then c.basis is null when 'basis' then c.futures_price is null else c.cash_price is null end;
  if k='price' or (k='correct' and p_request->'value' is distinct from 'null'::jsonb) then
    if jsonb_typeof(p_request->'value') is distinct from 'number' then raise exception 'enter a price'; end if;
    val := (p_request->>'value')::numeric;
    if c.minimum_price is not null and val + premium < c.minimum_price then
      raise exception 'cash price including premium is below the contract minimum';
    end if;
    if val<>round(val,6) or (val<=0 and (k='correct' or c.contract_type<>'hta')) then raise exception 'invalid price'; end if;
  end if;
  if k='price' then
    if not open_price or jsonb_typeof(p_request->'bushels') is distinct from 'number' then raise exception 'check price and bushels'; end if;
    bu := (p_request->>'bushels')::numeric;
    if bu <= 0 or bu <> round(bu,2) or qty + bu > c.bushels then raise exception 'check remaining bushels'; end if;
    price := val + premium + case c.contract_type when 'hta' then c.futures_price when 'basis' then c.basis else 0 end;
    if price < 0 or price >= 1000000 then raise exception 'check final price'; end if;
    if qty + bu = c.bushels then
      c.cash_price := round((gross + price * bu)/c.bushels,6);
      if c.contract_type='hta' then c.basis := c.cash_price-premium-c.futures_price;
      elsif c.contract_type='basis' then c.futures_price := c.cash_price-premium-c.basis;
      else c.cash_price := c.cash_price-premium; end if;
    end if;
  elsif k='roll' then
    if not open_price or c.contract_type <> 'hta' or c.futures_month is null
        or coalesce(p_request->>'month','') !~ '^[0-9]{4}-(0[1-9]|1[0-2])-01$'
        or (p_request->>'month')::date = c.futures_month
        or jsonb_typeof(p_request->'spread') is distinct from 'number'
        or jsonb_typeof(p_request->'fee_cents') is distinct from 'number'
        then raise exception 'check HTA reference months, spread and fee'; end if;
    spread := (p_request->>'spread')::numeric;
    if (p_request->>'fee_cents')::numeric <> trunc((p_request->>'fee_cents')::numeric)
      or (p_request->>'fee_cents')::numeric not between 0 and 2147483647-c.fee_cents then raise exception 'invalid roll fee'; end if;
    fee := (p_request->>'fee_cents')::numeric::bigint;
    if spread<>round(spread,6) or c.futures_price+spread<=0 or fee<0 then raise exception 'invalid spread or fee'; end if;
    c.futures_month := (p_request->>'month')::date;
    c.futures_price := c.futures_price + spread;
    c.fee_cents := coalesce(c.fee_cents,0)+fee;
  else
    if jsonb_typeof(p_request->'crop_year') is distinct from 'number' then raise exception 'missing crop year'; end if;
    if (p_request->>'crop_year')::numeric <> trunc((p_request->>'crop_year')::numeric)
      or (p_request->>'crop_year')::numeric not between 1900 and 2200 then raise exception 'invalid harvest year'; end if;
    yr := (p_request->>'crop_year')::numeric::integer;
    if p_request->'sale_date' = 'null'::jsonb then c.sale_date := null;
    elsif p_request ? 'sale_date' then
      if coalesce(p_request->>'sale_date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise exception 'invalid sale date'; end if;
      c.sale_date := (p_request->>'sale_date')::date;
    end if;
    if p_request ? 'futures_month' then
      if c.futures_month is not null or c.contract_type <> 'hta' or not open_price
        or coalesce(p_request->>'futures_month','') !~ '^[0-9]{4}-(0[1-9]|1[0-2])-01$' then raise exception 'invalid original futures month'; end if;
      c.futures_month := (p_request->>'futures_month')::date;
    end if;
    if yr <> c.crop_year then
      if exists(select 1 from public.grain_loads where farm_id=c.farm_id and destination_grain_contract_id=c.id)
         or c.firm_offer_id is not null or exists(select 1 from public.firm_offers where farm_id=c.farm_id and filled_contract_id=c.id)
         or not exists(select 1 from public.production_estimates
           where farm_id=c.farm_id and commodity_id=c.commodity_id and crop_year=yr
           and operating_entity_id is not distinct from c.operating_entity_id and enterprise_label is not distinct from c.enterprise_label)
         then raise exception 'check linked tickets, offers and destination crop first'; end if;
      c.crop_year := yr;
    elsif val is null and c.sale_date is not distinct from (original->>'sale_date')::date
      and not (p_request ? 'futures_month') then raise exception 'no change requested'; end if;
    if val is not null then
      if open_price then raise exception 'finish pricing before replacing a whole price'; end if;
      if c.contract_type='hta' then c.basis := val-c.futures_price;
      elsif c.contract_type='basis' then c.futures_price := val-c.basis;
      elsif c.futures_price is not null and c.basis is not null then c.basis := val-c.futures_price; end if;
      c.cash_price := val + case when c.contract_type in ('hta','basis') then premium else 0 end;
    end if;
  end if;
  perform set_config('farmrx.amending_contract_id',c.id::text,true);
  perform set_config('farmrx.finalizing_contract_id',c.id::text,true);
  update public.grain_contracts set crop_year=c.crop_year,sale_date=c.sale_date,futures_price=c.futures_price,basis=c.basis,
    cash_price=c.cash_price,fee_cents=c.fee_cents,futures_month=c.futures_month,updated_at=clock_timestamp(),
    marketing_history=c.marketing_history || jsonb_build_array(jsonb_build_object(
      'request',p_request,'at',clock_timestamp(),'by',auth.uid(),'before',original,'price',price))
    where id=c.id and farm_id=p_farm_id returning * into c;
  perform set_config('farmrx.amending_contract_id','',true);
  perform set_config('farmrx.finalizing_contract_id','',true);
  return to_jsonb(c);
end $$;
revoke all on function public.amend_grain_contract(uuid,uuid,timestamptz,jsonb) from public,anon;
grant execute on function public.amend_grain_contract(uuid,uuid,timestamptz,jsonb) to authenticated;
