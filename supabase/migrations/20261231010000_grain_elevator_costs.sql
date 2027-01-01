-- Keep one remembered hauling-and-fee estimate for each farm and elevator.
create table public.grain_elevator_costs (
  farm_id uuid not null references public.farms(id) on delete cascade,
  elevator_key text not null,
  cost_per_bushel numeric(12, 6),
  updated_at timestamptz not null default clock_timestamp(),
  primary key (farm_id, elevator_key),
  constraint grain_elevator_costs_key_normalized check (
    length(elevator_key) between 1 and 200
    and elevator_key = translate(elevator_key, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz')
    and elevator_key !~ E'^[ \t\n\r\f\013]'
    and elevator_key !~ E'[ \t\n\r\f\013]$'
    and elevator_key !~ E'[\t\n\r\f\013]'
    and elevator_key !~ E'[ \t\n\r\f\013]{2}'
  ),
  constraint grain_elevator_costs_amount check (
    cost_per_bushel is null or (cost_per_bushel >= 0 and cost_per_bushel < 'Infinity'::numeric)
  )
);

alter table public.grain_elevator_costs enable row level security;
revoke all on table public.grain_elevator_costs from public, anon, authenticated, service_role;
grant select on table public.grain_elevator_costs to authenticated;

create policy grain_elevator_costs_select
on public.grain_elevator_costs for select to authenticated
using (public.can_read_private_financials(farm_id));

create trigger farm_access_epoch_guard before insert or update or delete
  on public.grain_elevator_costs for each row execute function public.guard_row_farm_access_epoch();

create function public.save_grain_elevator_cost(
  p_farm_id uuid,
  p_elevator_key text,
  p_cost_per_bushel numeric,
  p_expected_updated_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_elevator_key text;
  v_saved public.grain_elevator_costs%rowtype;
begin
  perform public.assert_current_farm_access_epoch(p_farm_id);
  if auth.uid() is null
    or not public.can_edit_farm(p_farm_id)
    or not public.can_read_private_financials(p_farm_id) then
    raise exception using errcode = '42501', message = 'you do not have permission to edit this farm';
  end if;

  if p_elevator_key is null then
    raise exception 'Enter an elevator name up to 200 characters.';
  end if;
  v_elevator_key := pg_catalog.translate(p_elevator_key, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz');
  v_elevator_key := pg_catalog.regexp_replace(v_elevator_key, E'^[ \t\n\r\f\013]+|[ \t\n\r\f\013]+$', '', 'g');
  v_elevator_key := pg_catalog.regexp_replace(v_elevator_key, E'[ \t\n\r\f\013]+', ' ', 'g');
  if pg_catalog.length(v_elevator_key) not between 1 and 200 then
    raise exception 'Enter an elevator name up to 200 characters.';
  end if;

  if p_cost_per_bushel is not null
    and (pg_catalog.lower(p_cost_per_bushel::text) in ('nan', 'infinity', '-infinity')
      or p_cost_per_bushel < 0 or p_cost_per_bushel >= 1000000
      or pg_catalog.scale(p_cost_per_bushel) > 6) then
    raise exception 'Enter hauling and fees from $0 to less than $1,000,000 per bushel with up to six decimals.';
  end if;

  -- Serialize first writes as well as row updates for this farm/elevator key.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_farm_id::text || pg_catalog.chr(31) || v_elevator_key, 0));
  select * into v_saved
  from public.grain_elevator_costs cost
  where cost.farm_id = p_farm_id and cost.elevator_key = v_elevator_key
  for update;

  if found then
    if p_expected_updated_at is null or v_saved.updated_at is distinct from p_expected_updated_at then
      raise exception using errcode = 'PT409', message = 'FARM_RX_ELEVATOR_COST_CHANGED';
    end if;
    update public.grain_elevator_costs cost
    set cost_per_bushel = p_cost_per_bushel,
        updated_at = greatest(pg_catalog.clock_timestamp(), v_saved.updated_at + interval '1 microsecond')
    where cost.farm_id = p_farm_id and cost.elevator_key = v_elevator_key
    returning * into v_saved;
  else
    if p_expected_updated_at is not null then
      raise exception using errcode = 'PT409', message = 'FARM_RX_ELEVATOR_COST_CHANGED';
    end if;
    insert into public.grain_elevator_costs (farm_id, elevator_key, cost_per_bushel)
    values (p_farm_id, v_elevator_key, p_cost_per_bushel)
    returning * into v_saved;
  end if;

  if not found then
    raise exception 'Farm Rx could not confirm the elevator cost was saved.';
  end if;
  return to_jsonb(v_saved);
end;
$$;

revoke all on function public.save_grain_elevator_cost(uuid, text, numeric, timestamptz)
from public, anon, authenticated, service_role;
grant execute on function public.save_grain_elevator_cost(uuid, text, numeric, timestamptz)
to authenticated;
