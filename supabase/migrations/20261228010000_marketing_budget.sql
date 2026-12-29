alter table public.crop_budgets
  add column marketing_active boolean not null default false,
  add column profit_goal_per_acre numeric(14,2) not null default 0
    check (profit_goal_per_acre >= 0 and profit_goal_per_acre < 'Infinity'::numeric),
  add column delivery_cost_per_bushel numeric(12,4) not null default 0
    check (delivery_cost_per_bushel >= 0 and delivery_cost_per_bushel < 'Infinity'::numeric),
  add constraint crop_budgets_marketing_setup_complete
    check (not marketing_active or notes is null or notes not in (
      'farmrx:setup:Purdue 2027', 'farmrx:setup:U of I 2027', 'farmrx:setup:U of I 2026'
    ));

create unique index crop_budgets_one_marketing_budget_per_scope
  on public.crop_budgets (farm_id, crop_year, commodity_id, operating_entity_id, enterprise_label) nulls not distinct
  where marketing_active;

create function public.set_active_marketing_budget(
  p_farm_id uuid,
  p_budget_id uuid,
  p_profit_goal_per_acre numeric,
  p_delivery_cost_per_bushel numeric,
  p_expected_active_budget_id uuid,
  p_expected_updated_at timestamptz
)
returns public.crop_budgets
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  selected public.crop_budgets%rowtype;
  current_active_id uuid;
begin
  -- Serialize before taking budget row locks so two switches cannot deadlock while deactivating each other.
  perform pg_advisory_xact_lock(hashtextextended(p_farm_id::text, 0));
  if p_profit_goal_per_acre is null or p_profit_goal_per_acre < 0 or p_profit_goal_per_acre >= 'Infinity'::numeric
    or p_delivery_cost_per_bushel is null or p_delivery_cost_per_bushel < 0 or p_delivery_cost_per_bushel >= 'Infinity'::numeric
    or p_expected_updated_at is null then
    raise exception 'invalid marketing budget settings';
  end if;

  select * into selected
  from public.crop_budgets
  where id = p_budget_id and farm_id = p_farm_id
  for update;
  if not found then raise exception 'MARKETING_BUDGET_CHANGED'; end if;

  select id into current_active_id
  from public.crop_budgets
  where farm_id = selected.farm_id
    and crop_year = selected.crop_year
    and commodity_id = selected.commodity_id
    and operating_entity_id is not distinct from selected.operating_entity_id
    and enterprise_label is not distinct from selected.enterprise_label
    and marketing_active
  for update;

  if current_active_id = p_budget_id
    and selected.profit_goal_per_acre = p_profit_goal_per_acre
    and selected.delivery_cost_per_bushel = p_delivery_cost_per_bushel then
    return selected;
  end if;
  if current_active_id is distinct from p_expected_active_budget_id
    or selected.updated_at is distinct from p_expected_updated_at then
    raise exception 'MARKETING_BUDGET_CHANGED';
  end if;

  update public.crop_budgets
  set marketing_active = false,
      updated_at = clock_timestamp()
  where farm_id = selected.farm_id
    and crop_year = selected.crop_year
    and commodity_id = selected.commodity_id
    and operating_entity_id is not distinct from selected.operating_entity_id
    and enterprise_label is not distinct from selected.enterprise_label
    and marketing_active;

  update public.crop_budgets
  set marketing_active = true,
      profit_goal_per_acre = p_profit_goal_per_acre,
      delivery_cost_per_bushel = p_delivery_cost_per_bushel,
      updated_at = clock_timestamp()
  where id = p_budget_id and farm_id = p_farm_id
  returning * into selected;
  if not found then raise exception 'MARKETING_BUDGET_CHANGED'; end if;
  return selected;
end $$;

revoke all on function public.set_active_marketing_budget(uuid,uuid,numeric,numeric,uuid,timestamptz) from public, anon;
grant execute on function public.set_active_marketing_budget(uuid,uuid,numeric,numeric,uuid,timestamptz) to authenticated;
