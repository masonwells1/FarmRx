-- Save plan checks and new targets as one transaction and reject stale target lists.
create function public.save_marketing_plan_and_targets(
  p_farm_id uuid, p_crop_year integer, p_commodity_id text, p_operating_entity_id uuid,
  p_enterprise_label text, p_harvest_month integer, p_pre_harvest_limit_pct numeric,
  p_storage_capacity_bushels numeric, p_cash_needed_by date, p_cash_need_amount numeric,
  p_timing_by_month jsonb, p_expected_settings_updated_at timestamptz,
  p_expected_targets jsonb, p_new_targets jsonb
)
returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  v_settings public.marketing_plan_settings%rowtype;
  v_targets jsonb := '[]'::jsonb;
  v_saved_count integer;
begin
  if p_expected_targets is null or pg_catalog.jsonb_typeof(p_expected_targets) <> 'array' then
    raise exception 'expected marketing targets are invalid; reload and try again';
  end if;
  if (select pg_catalog.count(*) from pg_catalog.jsonb_array_elements(p_expected_targets) e
        where pg_catalog.jsonb_typeof(e) <> 'object'
          or not (e ? 'id') or not (e ? 'updated_at')
          or pg_catalog.jsonb_typeof(e->'id') <> 'string'
          or pg_catalog.jsonb_typeof(e->'updated_at') <> 'string') <> 0
    or (select pg_catalog.count(*) from pg_catalog.jsonb_array_elements(p_expected_targets) e) <>
       (select pg_catalog.count(distinct e->>'id') from pg_catalog.jsonb_array_elements(p_expected_targets) e) then
    raise exception 'expected marketing targets are invalid; reload and try again';
  end if;
  if p_new_targets is null or pg_catalog.jsonb_typeof(p_new_targets) <> 'array' then
    raise exception 'new marketing targets must be a JSON array';
  end if;

  -- Match the shared lock held by the existing settings and target routines.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    pg_catalog.jsonb_build_array(p_farm_id, p_crop_year, p_commodity_id,
      p_operating_entity_id, p_enterprise_label)::text, 0
  ));

  if (select pg_catalog.count(*) from public.marketing_plan_targets t
      where t.farm_id = p_farm_id and t.crop_year = p_crop_year and t.commodity_id = p_commodity_id
        and t.operating_entity_id is not distinct from p_operating_entity_id
        and t.enterprise_label is not distinct from p_enterprise_label)
       <> pg_catalog.jsonb_array_length(p_expected_targets)
    or exists (select 1 from pg_catalog.jsonb_array_elements(p_expected_targets) e
      where not exists (select 1 from public.marketing_plan_targets t
        where t.farm_id = p_farm_id and t.crop_year = p_crop_year and t.commodity_id = p_commodity_id
          and t.operating_entity_id is not distinct from p_operating_entity_id
          and t.enterprise_label is not distinct from p_enterprise_label
          and t.id = (e->>'id')::uuid and t.updated_at = (e->>'updated_at')::timestamptz)) then
    raise exception 'MARKETING_PLAN_TARGETS_CHANGED';
  end if;

  v_settings := public.save_marketing_plan_settings(
    p_farm_id, p_crop_year, p_commodity_id, p_operating_entity_id, p_enterprise_label,
    p_harvest_month, p_pre_harvest_limit_pct, p_storage_capacity_bushels,
    p_cash_needed_by, p_cash_need_amount, p_timing_by_month, p_expected_settings_updated_at
  );

  if p_new_targets is not null and pg_catalog.jsonb_typeof(p_new_targets) = 'array'
    and pg_catalog.jsonb_array_length(p_new_targets) > 0 then
    perform 1 from public.append_marketing_plan_targets(
      p_farm_id, p_crop_year, p_commodity_id, p_operating_entity_id, p_enterprise_label, p_new_targets
    );
    select pg_catalog.count(*) into v_saved_count
      from public.marketing_plan_targets t, pg_catalog.jsonb_array_elements(p_new_targets) e
     where t.farm_id = p_farm_id and t.crop_year = p_crop_year and t.commodity_id = p_commodity_id
       and t.operating_entity_id is not distinct from p_operating_entity_id
       and t.enterprise_label is not distinct from p_enterprise_label
       and t.id = (e->>'id')::uuid;
    if v_saved_count <> pg_catalog.jsonb_array_length(p_new_targets) then
      raise exception 'Farm Rx could not confirm the marketing targets were saved.';
    end if;
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(t) order by t.target_month, t.id), '[]'::jsonb)
      into v_targets
      from public.marketing_plan_targets t, pg_catalog.jsonb_array_elements(p_new_targets) e
     where t.farm_id = p_farm_id and t.crop_year = p_crop_year and t.commodity_id = p_commodity_id
       and t.operating_entity_id is not distinct from p_operating_entity_id
       and t.enterprise_label is not distinct from p_enterprise_label
       and t.id = (e->>'id')::uuid;
  end if;

  return pg_catalog.jsonb_build_object('settings', pg_catalog.to_jsonb(v_settings), 'targets', v_targets);
end;
$$;

revoke all on function public.save_marketing_plan_and_targets(
  uuid, integer, text, uuid, text, integer, numeric, numeric, date, numeric, jsonb, timestamptz, jsonb, jsonb
) from public, anon, service_role;
grant execute on function public.save_marketing_plan_and_targets(
  uuid, integer, text, uuid, text, integer, numeric, numeric, date, numeric, jsonb, timestamptz, jsonb, jsonb
) to authenticated;
