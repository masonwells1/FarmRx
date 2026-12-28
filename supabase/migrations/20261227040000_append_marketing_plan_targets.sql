-- Add new marketing target months under the same scope lock as the existing
-- replacement RPC. The existing rows are included in the desired state only
-- after the lock is held, so an append cannot race a plan replacement.
create or replace function public.append_marketing_plan_targets(
  p_farm_id uuid,
  p_crop_year integer,
  p_commodity_id text,
  p_operating_entity_id uuid,
  p_enterprise_label text,
  p_targets jsonb
)
returns setof public.marketing_plan_targets
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_current jsonb;
begin
  if p_farm_id is null or auth.uid() is null then
    raise exception 'authentication and farm are required';
  end if;
  if not public.can_edit_farm(p_farm_id)
    or not public.can_read_private_financials(p_farm_id) then
    raise exception 'you do not have permission to edit this farm''s grain plan';
  end if;
  if p_crop_year is null or p_crop_year not between 1900 and 2200 then
    raise exception 'crop year must be between 1900 and 2200';
  end if;
  if p_commodity_id is null or not exists (select 1 from public.commodities c where c.id = p_commodity_id) then
    raise exception 'commodity does not exist';
  end if;
  if p_operating_entity_id is not null and not exists (
    select 1 from public.entities e where e.id = p_operating_entity_id and e.farm_id = p_farm_id
  ) then
    raise exception 'operating entity does not belong to this farm';
  end if;
  if p_enterprise_label is not null and (
    p_enterprise_label <> btrim(p_enterprise_label)
    or length(p_enterprise_label) not between 1 and 160
  ) then
    raise exception 'enterprise label must be trimmed and between 1 and 160 characters';
  end if;
  if jsonb_typeof(p_targets) is distinct from 'array' then
    raise exception 'targets must be a JSON array';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(
    jsonb_build_array(p_farm_id, p_crop_year, p_commodity_id,
      p_operating_entity_id, p_enterprise_label)::text, 0
  ));

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', mpt.id,
    'farm_id', mpt.farm_id,
    'crop_year', mpt.crop_year,
    'commodity_id', mpt.commodity_id,
    'operating_entity_id', mpt.operating_entity_id,
    'enterprise_label', mpt.enterprise_label,
    'target_month', mpt.target_month,
    'target_pct_of_production', mpt.target_pct_of_production,
    'target_price', mpt.target_price,
    'breakeven_relative_pct', mpt.breakeven_relative_pct,
    'deadline', mpt.deadline,
    'notes', mpt.notes
  ) order by mpt.target_month), '[]'::jsonb)
  into v_current
  from public.marketing_plan_targets mpt
  where mpt.farm_id = p_farm_id
    and mpt.crop_year = p_crop_year
    and mpt.commodity_id = p_commodity_id
    and mpt.operating_entity_id is not distinct from p_operating_entity_id
    and mpt.enterprise_label is not distinct from p_enterprise_label;

  -- The existing RPC validates all target fields, duplicate IDs/months,
  -- percentages, scope and permissions, then writes atomically while holding
  -- this same transaction lock. Since current rows are part of the desired
  -- state, this append cannot remove or update any saved target.
  return query
  select * from public.replace_marketing_plan_targets(
    p_farm_id, p_crop_year, p_commodity_id, p_operating_entity_id,
    p_enterprise_label, v_current || p_targets
  );
end;
$$;

revoke all on function public.append_marketing_plan_targets(
  uuid, integer, text, uuid, text, jsonb
) from public, anon, authenticated;

grant execute on function public.append_marketing_plan_targets(
  uuid, integer, text, uuid, text, jsonb
) to authenticated;
