-- Durable, owner-scoped email candidates shared by Grain page opens and the scheduler.
create table public.grain_email_delivery_config (
  singleton boolean primary key default true check (singleton),
  enabled_after timestamptz not null
);
insert into public.grain_email_delivery_config(singleton, enabled_after)
values (true, transaction_timestamp());
alter table public.grain_email_delivery_config enable row level security;
revoke all on public.grain_email_delivery_config from public, anon, authenticated, service_role;

create table public.grain_email_deliveries (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  farm_id uuid not null references public.farms(id) on delete cascade,
  event_key text not null check (length(event_key) between 1 and 200),
  owner_id uuid not null references auth.users(id) on delete cascade,
  access_epoch bigint not null check (access_epoch > 0),
  first_attempt_at timestamptz not null default now(),
  claimed_at timestamptz not null default now(),
  sent_at timestamptz,
  pending_copy jsonb,
  review_needed boolean not null default false,
  lease uuid not null default pg_catalog.gen_random_uuid(),
  unique (farm_id, event_key)
);
create index grain_email_deliveries_owner_idx on public.grain_email_deliveries(owner_id);
create index grain_email_deliveries_claimed_at_idx on public.grain_email_deliveries(claimed_at);
alter table public.grain_email_deliveries enable row level security;
create trigger farm_access_epoch_guard before insert or update or delete on public.grain_email_deliveries
for each row execute function public.guard_row_farm_access_epoch();
revoke all on public.grain_email_deliveries from public, anon, authenticated, service_role;
grant select, update (sent_at, pending_copy, review_needed) on public.grain_email_deliveries to service_role;

-- Keep legacy recipient lists disabled until the current owner saves them.
alter table public.grain_alert_settings
  add column recipient_owner_id uuid references auth.users(id) on delete set null,
  add column recipient_access_epoch bigint check (recipient_access_epoch is null or recipient_access_epoch > 0);

create index grain_alert_settings_recipient_owner_idx on public.grain_alert_settings(recipient_owner_id);

create function public.stamp_grain_alert_recipient_owner()
returns trigger language plpgsql security definer set search_path = ''
as $function$
begin
  -- 0027 already checks the list length and email shape. Also reject mail
  -- delimiters that the delivery handler cannot use in a recipient.
  if exists(select 1 from pg_catalog.unnest(new.alert_emails) as t(email) where email ~ '[;<>]') then
    raise exception using errcode='23514',message='Enter only complete email addresses.';
  end if;
  new.recipient_owner_id := null;
  new.recipient_access_epoch := null;
  if auth.uid() is not null then
    select m.user_id,e.access_epoch into new.recipient_owner_id,new.recipient_access_epoch
    from public.farm_memberships m join public.farm_access_epochs e
      on e.farm_id=m.farm_id and e.user_id=m.user_id
    where m.farm_id=new.farm_id and m.role='owner' and m.status='active'
    order by m.user_id limit 1;
    if new.recipient_owner_id is distinct from auth.uid() then
      raise exception using errcode='42501',message='Only the owner receiving grain alerts can change copies.';
    end if;
  end if;
  return new;
end;
$function$;
create trigger grain_alert_settings_stamp_recipient_owner
before insert or update on public.grain_alert_settings
for each row execute function public.stamp_grain_alert_recipient_owner();
revoke all on function public.stamp_grain_alert_recipient_owner() from public,anon,authenticated,service_role;

drop policy grain_alert_settings_insert on public.grain_alert_settings;
create policy grain_alert_settings_insert on public.grain_alert_settings for insert to authenticated
with check (public.can_edit_farm(farm_id) and public.can_read_private_financials(farm_id)
  and exists(select 1 from public.farm_memberships m where m.farm_id=grain_alert_settings.farm_id
    and m.user_id=(select auth.uid()) and m.role='owner' and m.status='active'));
drop policy grain_alert_settings_update on public.grain_alert_settings;
create policy grain_alert_settings_update on public.grain_alert_settings for update to authenticated
using (public.can_edit_farm(farm_id) and public.can_read_private_financials(farm_id)
  and exists(select 1 from public.farm_memberships m where m.farm_id=grain_alert_settings.farm_id
    and m.user_id=(select auth.uid()) and m.role='owner' and m.status='active'))
with check (public.can_edit_farm(farm_id) and public.can_read_private_financials(farm_id)
  and exists(select 1 from public.farm_memberships m where m.farm_id=grain_alert_settings.farm_id
    and m.user_id=(select auth.uid()) and m.role='owner' and m.status='active'));
drop policy grain_alert_settings_delete on public.grain_alert_settings;
create policy grain_alert_settings_delete on public.grain_alert_settings for delete to authenticated
using (public.can_edit_farm(farm_id) and public.can_read_private_financials(farm_id)
  and exists(select 1 from public.farm_memberships m where m.farm_id=grain_alert_settings.farm_id
    and m.user_id=(select auth.uid()) and m.role='owner' and m.status='active'));

create function public.grain_email_candidates(
  p_farm_id uuid default null,
  p_kind text default null,
  p_source_id uuid default null,
  p_now timestamptz default now()
)
returns table (
  farm_id uuid, owner_id uuid, access_epoch bigint, kind text, source_id uuid,
  observation_id uuid, event_key text, crop_year integer, commodity_name text,
  reminder_date date, report_name text, threshold numeric, direction text,
  bid_price numeric, bid_date date, marketed_pct numeric, today date,
  active_lease uuid, approved_emails text[]
)
language sql stable security definer set search_path = ''
as $function$
  with config as (select c.enabled_after from public.grain_email_delivery_config c where c.singleton),
  active_farms as (
    select f.id as farm_id, owner.user_id as owner_id, epoch.access_epoch,
      f.time_zone, (p_now at time zone f.time_zone)::date as today
    from public.farms f
    join lateral (
      select m.user_id from public.farm_memberships m
      where m.farm_id=f.id and m.role='owner' and m.status='active'
      order by m.user_id limit 1
    ) owner on true
    join public.farm_access_epochs epoch on epoch.farm_id=f.id and epoch.user_id=owner.user_id
    where p_farm_id is null or f.id=p_farm_id
  ),
  plan_deadlines as (
    select f.farm_id,f.owner_id,f.access_epoch,'target_deadline'::text as kind,
      t.id as source_id,null::uuid as observation_id,
      'deadline:'||t.id::text||':'||t.deadline::text||':'||
        case when t.deadline=f.today then 'due' else 'seven-days' end as event_key,
      t.crop_year,c.name as commodity_name,t.deadline as reminder_date,null::text as report_name,
      null::numeric as threshold,null::text as direction,null::numeric as bid_price,null::date as bid_date,
      null::numeric as marketed_pct,f.today
    from active_farms f join public.marketing_plan_targets t on t.farm_id=f.farm_id
    join public.commodities c on c.id=t.commodity_id
    where t.deadline in(f.today,f.today+7)
  ),
  -- The gateway's manual and per-commodity slices both read public.cash_bids
  -- (latest_cash_bids_per_commodity in 20260920160000). SQL needs no page cap.
  plan_prices as (
    select f.farm_id,f.owner_id,f.access_epoch,'price_target'::text as kind,
      t.id as source_id,b.id as observation_id,
      'price:'||t.id::text||':'||pg_catalog.trim_scale(t.target_price)::text||':'||b.id::text as event_key,
      t.crop_year,c.name as commodity_name,null::date as reminder_date,null::text as report_name,
      t.target_price as threshold,'at_or_above'::text as direction,b.cash_price as bid_price,b.bid_date,
      null::numeric as marketed_pct,f.today
    from active_farms f join public.marketing_plan_targets t on t.farm_id=f.farm_id
    join public.commodities c on c.id=t.commodity_id
    join lateral (
      select cb.id,cb.cash_price,cb.bid_date from public.cash_bids cb
      where cb.farm_id=f.farm_id and cb.commodity_id=t.commodity_id
        and cb.cash_price is not null and cb.bid_date<=f.today
        and p_now-(((cb.bid_date+1)::timestamp at time zone 'UTC')-interval '1 second')<=interval '36 hours'
        and extract(isodow from cb.bid_date) between 1 and 5
        and not public.cash_bid_is_feed(cb.feed_source,cb.notes)
        and public.cash_bid_eligible_for_crop_year(t.commodity_id,t.crop_year,cb.bid_date,cb.delivery_start,cb.delivery_end)
      order by cb.cash_price desc,cb.bid_date desc,cb.id desc limit 1
    ) b on t.target_price is not null and b.cash_price>=t.target_price
  ),
  reports as (
    select f.farm_id,f.owner_id,f.access_epoch,'usda_report'::text as kind,
      r.id as source_id,null::uuid as observation_id,
      'report:'||r.id::text||':'||r.report_date::text||':'||
        case when r.report_date=f.today then 'due' else 'seven-days' end as event_key,
      null::integer as crop_year,null::text as commodity_name,r.report_date as reminder_date,
      r.report_name,null::numeric as threshold,null::text as direction,null::numeric as bid_price,
      null::date as bid_date,null::numeric as marketed_pct,f.today
    from active_farms f join public.usda_report_dates r on r.report_date in(f.today,f.today+7)
    where exists(select 1 from public.marketing_plan_targets t where t.farm_id=f.farm_id)
       or exists(select 1 from public.marketing_alert_rules t where t.farm_id=f.farm_id)
       or exists(select 1 from public.production_estimates t where t.farm_id=f.farm_id)
       or exists(select 1 from public.grain_contracts t where t.farm_id=f.farm_id)
       or exists(select 1 from public.cash_bids t where t.farm_id=f.farm_id
         and not public.cash_bid_is_feed(t.feed_source,t.notes))
  ),
  current_rules as (
    select f.farm_id,f.owner_id,f.access_epoch,r.id as source_id,r.crop_year,c.name as commodity_name,
      r.rule_type::text as rule_type,r.direction::text as direction,r.threshold,r.remind_on,
      s.fired_at,f.time_zone,f.today,b.id as bid_id,b.cash_price as bid_price,b.bid_date,calc.marketed_pct
    from active_farms f join public.marketing_alert_rules r on r.farm_id=f.farm_id and r.active
    join public.commodities c on c.id=r.commodity_id
    join public.alert_rule_states s on s.rule_id=r.id and s.is_condition_true
      and s.fired_at >= (select enabled_after from config)
    left join lateral public.latest_eligible_cash_bid(f.farm_id,r.commodity_id,r.crop_year,f.today) b
      on r.rule_type='price_target'
    left join lateral (
      select case when production.total>0 then contracts.total/production.total*100 end as marketed_pct
      from (
        select coalesce(sum(case when pe.drives_math='actual' and pe.actual_bushels is not null
          then pe.actual_bushels else pe.expected_bushels end),0) as total
        from public.production_estimates pe where pe.farm_id=f.farm_id and pe.crop_year=r.crop_year
          and pe.commodity_id=r.commodity_id and pe.operating_entity_id is not distinct from r.operating_entity_id
          and pe.enterprise_label is not distinct from r.enterprise_label
      ) production cross join (
        select coalesce(sum(gc.bushels),0) as total from public.grain_contracts gc
        where gc.farm_id=f.farm_id and gc.crop_year=r.crop_year and gc.commodity_id=r.commodity_id
          and gc.operating_entity_id is not distinct from r.operating_entity_id
          and gc.enterprise_label is not distinct from r.enterprise_label
      ) contracts
    ) calc on r.rule_type='pct_marketed_goal'
  ),
  marketing as (
    select r.farm_id,r.owner_id,r.access_epoch,
      case r.rule_type when 'price_target' then 'marketing_price_target'
        when 'pct_marketed_goal' then 'marketing_pct_marketed_goal' else 'marketing_deadline' end as kind,
      r.source_id,r.bid_id as observation_id,
      'marketing-rule:'||r.source_id::text||':'||(r.fired_at at time zone r.time_zone)::date::text as event_key,
      r.crop_year,r.commodity_name,r.remind_on as reminder_date,null::text as report_name,
      r.threshold,r.direction,r.bid_price,r.bid_date,r.marketed_pct,r.today
    from current_rules r
    where (r.rule_type='price_target' and r.threshold is not null
        and r.direction in('at_or_above','at_or_below') and r.bid_price is not null
        and ((r.direction='at_or_above' and r.bid_price>=r.threshold)
          or (r.direction='at_or_below' and r.bid_price<=r.threshold)))
       or (r.rule_type='pct_marketed_goal' and r.threshold is not null
         and r.marketed_pct is not null and r.marketed_pct<r.threshold)
       or (r.rule_type='deadline' and r.remind_on between r.today and r.today+7)
  ),
  candidates as (
    select * from plan_prices union all select * from plan_deadlines
    union all select * from reports union all select * from marketing
  )
  select c.*,
    case when d.sent_at is null and d.owner_id=c.owner_id and d.access_epoch=c.access_epoch
           and d.claimed_at>p_now-interval '2 minutes' then d.lease end,
    case when p_farm_id is not null and settings.recipient_owner_id=c.owner_id
      and settings.recipient_access_epoch=c.access_epoch
      then settings.alert_emails else '{}'::text[] end
  from candidates c
  left join public.grain_alert_settings settings on settings.farm_id=c.farm_id
  left join public.grain_email_deliveries d on d.farm_id=c.farm_id and d.event_key=c.event_key
  where (p_kind is null or c.kind=p_kind) and (p_source_id is null or c.source_id=p_source_id)
    and case
      -- The final check for a single farm must see its own lease.
      when p_farm_id is not null then true
      when d.id is null then true
      when d.sent_at is not null or d.review_needed then false
      -- A failed request may already have been accepted. Never retarget or
      -- replay that private email under a different owner's access grant.
      else d.owner_id=c.owner_id and d.access_epoch=c.access_epoch
        and d.claimed_at<=p_now-interval '2 minutes' and d.first_attempt_at>p_now-interval '23 hours'
    end
  order by d.claimed_at nulls first, c.farm_id, c.event_key
$function$;
revoke all on function public.grain_email_candidates(uuid,text,uuid,timestamptz) from public,anon,authenticated;
grant execute on function public.grain_email_candidates(uuid,text,uuid,timestamptz) to service_role;

create function public.claim_grain_email(p_farm_id uuid,p_event_key text,p_owner_id uuid,p_access_epoch bigint)
returns table(delivery_id uuid,lease_id uuid,pending_copy jsonb)
language plpgsql security definer set search_path = ''
as $function$
declare v_id uuid; v_lease uuid;
begin
  if p_farm_id is null or p_owner_id is null or p_access_epoch is null or p_access_epoch<1
     or p_event_key is null or length(p_event_key) not between 1 and 200 then return; end if;
  perform 1 from public.farm_memberships m join public.farm_access_epochs e
    on e.farm_id=m.farm_id and e.user_id=m.user_id where m.farm_id=p_farm_id and m.user_id=p_owner_id
      and m.role='owner' and m.status='active' and e.access_epoch=p_access_epoch for share of m,e;
  if not found then return; end if;
  insert into public.grain_email_deliveries(farm_id,event_key,owner_id,access_epoch)
  values(p_farm_id,p_event_key,p_owner_id,p_access_epoch)
  on conflict(farm_id,event_key) do nothing returning id,lease into v_id,v_lease;
  if v_id is null then
    update public.grain_email_deliveries d set owner_id=p_owner_id,access_epoch=p_access_epoch,
      claimed_at=pg_catalog.clock_timestamp(),lease=pg_catalog.gen_random_uuid()
    where d.farm_id=p_farm_id and d.event_key=p_event_key and d.sent_at is null and not d.review_needed
      and d.claimed_at<=pg_catalog.clock_timestamp()-interval '2 minutes'
      and d.first_attempt_at>pg_catalog.clock_timestamp()-interval '23 hours'
      and d.owner_id=p_owner_id and d.access_epoch=p_access_epoch
      and exists(select 1 from public.farm_memberships m join public.farm_access_epochs e
        on e.farm_id=m.farm_id and e.user_id=m.user_id where m.farm_id=p_farm_id and m.user_id=p_owner_id
          and m.role='owner' and m.status='active' and e.access_epoch=p_access_epoch)
    returning d.id,d.lease into v_id,v_lease;
  end if;
  if v_id is not null then
    return query select v_id,v_lease,d.pending_copy from public.grain_email_deliveries d where d.id=v_id;
  end if;
end;
$function$;
revoke all on function public.claim_grain_email(uuid,text,uuid,bigint) from public,anon,authenticated;
grant execute on function public.claim_grain_email(uuid,text,uuid,bigint) to service_role;
