create table public.marketing_plan_settings (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references public.farms(id) on delete cascade,
  crop_year integer not null check (crop_year between 1900 and 2200),
  commodity_id text not null references public.commodities(id),
  operating_entity_id uuid references public.entities(id),
  enterprise_label text check (enterprise_label is null or (enterprise_label = btrim(enterprise_label) and length(enterprise_label) between 1 and 160)),
  harvest_month smallint check (harvest_month is null or harvest_month between 1 and 12),
  pre_harvest_limit_pct numeric(5,2) check (pre_harvest_limit_pct is null or pre_harvest_limit_pct between 0 and 100),
  storage_capacity_bushels numeric(14,2) check (storage_capacity_bushels is null or (storage_capacity_bushels >= 0 and storage_capacity_bushels < 'Infinity'::numeric)),
  cash_needed_by date,
  cash_need_amount numeric(14,2) check (cash_need_amount is null or (cash_need_amount >= 0 and cash_need_amount < 'Infinity'::numeric)),
  timing_by_month jsonb not null default '{}'::jsonb check (jsonb_typeof(timing_by_month) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (cash_need_amount is null or cash_needed_by is not null),
  unique nulls not distinct (farm_id, crop_year, commodity_id, operating_entity_id, enterprise_label)
);

create index marketing_plan_settings_commodity_idx on public.marketing_plan_settings(commodity_id);
create index marketing_plan_settings_entity_idx on public.marketing_plan_settings(operating_entity_id);
alter table public.marketing_plan_settings enable row level security;
create policy marketing_plan_settings_select on public.marketing_plan_settings
  for select to authenticated using (public.can_read_private_financials(farm_id));
create trigger farm_access_epoch_guard before insert or update or delete
  on public.marketing_plan_settings for each row execute function public.guard_row_farm_access_epoch();
revoke all on public.marketing_plan_settings from public, anon, authenticated, service_role;
grant select on public.marketing_plan_settings to authenticated;

create function public.save_marketing_plan_settings(
  p_farm_id uuid, p_crop_year integer, p_commodity_id text, p_operating_entity_id uuid,
  p_enterprise_label text, p_harvest_month integer, p_pre_harvest_limit_pct numeric,
  p_storage_capacity_bushels numeric, p_cash_needed_by date, p_cash_need_amount numeric,
  p_timing_by_month jsonb, p_expected_updated_at timestamptz
)
returns public.marketing_plan_settings
language plpgsql security definer set search_path = ''
as $$
declare
  v_current public.marketing_plan_settings%rowtype;
  v_saved public.marketing_plan_settings%rowtype;
  v_month text;
  v_timing jsonb;
  v_delivery text;
  v_payment text;
  v_delivery_date date;
  v_payment_date date;
begin
  if p_farm_id is null or not public.can_edit_farm(p_farm_id)
    or not public.can_read_private_financials(p_farm_id) then
    raise exception 'you do not have permission to edit this farm''s marketing plan';
  end if;
  if p_crop_year is null or p_crop_year not between 1900 and 2200
    or p_commodity_id is null or not exists (select 1 from public.commodities c where c.id = p_commodity_id)
    or p_operating_entity_id is not null and not exists (select 1 from public.entities e where e.id = p_operating_entity_id and e.farm_id = p_farm_id)
    or p_enterprise_label is not null and (p_enterprise_label <> pg_catalog.btrim(p_enterprise_label) or pg_catalog.length(p_enterprise_label) not between 1 and 160) then
    raise exception 'marketing plan scope is invalid';
  end if;
  if p_harvest_month is not null and p_harvest_month not between 1 and 12
    or p_pre_harvest_limit_pct is not null and (p_harvest_month is null or p_pre_harvest_limit_pct <> round(p_pre_harvest_limit_pct, 2))
    or p_cash_need_amount <> round(p_cash_need_amount, 2) or p_storage_capacity_bushels <> round(p_storage_capacity_bushels, 2)
    or p_pre_harvest_limit_pct is not null and (p_pre_harvest_limit_pct < 0 or p_pre_harvest_limit_pct > 100)
    or p_storage_capacity_bushels is not null and (p_storage_capacity_bushels < 0 or p_storage_capacity_bushels >= 'Infinity'::numeric)
    or p_cash_need_amount is not null and (p_cash_needed_by is null or p_cash_need_amount < 0 or p_cash_need_amount >= 'Infinity'::numeric) then
    raise exception 'marketing plan settings are invalid';
  end if;
  if p_timing_by_month is null or pg_catalog.jsonb_typeof(p_timing_by_month) <> 'object'
    or (select count(*) from pg_catalog.jsonb_object_keys(p_timing_by_month)) > 36 then
    raise exception 'monthly delivery timing must be an object with at most 36 entries';
  end if;

  for v_month, v_timing in select key, value from pg_catalog.jsonb_each(p_timing_by_month) loop
    if v_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])-01$'
      or pg_catalog.jsonb_typeof(v_timing) <> 'object'
      or (select count(*) from pg_catalog.jsonb_object_keys(v_timing)) <> 2
      or not (v_timing ? 'delivery_month') or not (v_timing ? 'payment_date')
      or pg_catalog.jsonb_typeof(v_timing->'delivery_month') <> 'string'
      or pg_catalog.jsonb_typeof(v_timing->'payment_date') not in ('string', 'null') then
      raise exception 'a timing entry needs a delivery month and an optional payment date';
    end if;
    v_delivery := v_timing->>'delivery_month';
    v_payment := v_timing->>'payment_date';
    if v_delivery !~ '^[0-9]{4}-(0[1-9]|1[0-2])-01$'
      or v_month < pg_catalog.to_char(pg_catalog.make_date(p_crop_year - 1, 1, 1), 'YYYY-MM-DD')
      or v_month >= pg_catalog.to_char(pg_catalog.make_date(p_crop_year + 2, 1, 1), 'YYYY-MM-DD') then
      raise exception 'pricing and delivery months must be valid crop-plan months';
    end if;
    v_delivery_date := v_delivery::date;
    if pg_catalog.to_char(v_delivery_date, 'YYYY-MM-DD') <> v_delivery or v_delivery_date < v_month::date
      or p_harvest_month is not null and v_delivery_date < pg_catalog.make_date(p_crop_year, p_harvest_month, 1) then
      raise exception 'delivery must be on or after pricing and harvest';
    end if;
    if v_payment is not null then
      if v_payment !~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$' then
        raise exception 'payment date is invalid';
      end if;
      v_payment_date := v_payment::date;
      if pg_catalog.to_char(v_payment_date, 'YYYY-MM-DD') <> v_payment or v_payment_date < v_delivery_date then
        raise exception 'payment must be on or after delivery';
      end if;
    end if;
  end loop;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    pg_catalog.jsonb_build_array(p_farm_id, p_crop_year, p_commodity_id, p_operating_entity_id, p_enterprise_label)::text, 0
  ));
  select s.* into v_current from public.marketing_plan_settings s
    where s.farm_id = p_farm_id and s.crop_year = p_crop_year and s.commodity_id = p_commodity_id
      and s.operating_entity_id is not distinct from p_operating_entity_id
      and s.enterprise_label is not distinct from p_enterprise_label for update;
  if p_expected_updated_at is distinct from v_current.updated_at then
    raise exception 'MARKETING_PLAN_SETTINGS_CHANGED';
  end if;
  if v_current.id is null then
    insert into public.marketing_plan_settings (farm_id,crop_year,commodity_id,operating_entity_id,enterprise_label,
      harvest_month,pre_harvest_limit_pct,storage_capacity_bushels,cash_needed_by,cash_need_amount,timing_by_month)
    values (p_farm_id,p_crop_year,p_commodity_id,p_operating_entity_id,p_enterprise_label,
      p_harvest_month,p_pre_harvest_limit_pct,p_storage_capacity_bushels,p_cash_needed_by,p_cash_need_amount,p_timing_by_month)
    returning * into v_saved;
  else
    update public.marketing_plan_settings set harvest_month = p_harvest_month,
      pre_harvest_limit_pct = p_pre_harvest_limit_pct, storage_capacity_bushels = p_storage_capacity_bushels,
      cash_needed_by = p_cash_needed_by, cash_need_amount = p_cash_need_amount,
      timing_by_month = p_timing_by_month, updated_at = pg_catalog.clock_timestamp()
    where id = v_current.id returning * into v_saved;
  end if;
  return v_saved;
end;
$$;
revoke all on function public.save_marketing_plan_settings(uuid,integer,text,uuid,text,integer,numeric,numeric,date,numeric,jsonb,timestamptz) from public, anon, service_role;
grant execute on function public.save_marketing_plan_settings(uuid,integer,text,uuid,text,integer,numeric,numeric,date,numeric,jsonb,timestamptz) to authenticated;
