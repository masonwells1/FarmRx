-- Classify each new load explicitly and keep settlement/payment records farm-private.
alter table public.grain_loads
  add column sale_kind text check (sale_kind is null or sale_kind in ('sale', 'contract', 'storage', 'delayed_pricing'));

create table public.grain_settlements (
  id uuid primary key,
  farm_id uuid not null references public.farms(id) on delete cascade,
  grain_load_id uuid,
  grain_contract_delivery_id uuid,
  settled_on date not null,
  wet_bushels numeric(16,2) not null check (wet_bushels > 0),
  dry_bushels numeric(16,2) not null check (dry_bushels > 0 and dry_bushels <= wet_bushels),
  paid_bushels numeric(16,2) not null check (paid_bushels >= 0 and paid_bushels <= dry_bushels),
  shrink_bushels numeric(16,2) generated always as (wet_bushels - dry_bushels) stored,
  price_dollars_per_bu numeric(12,4) not null check (price_dollars_per_bu >= 0),
  gross_cents bigint generated always as (round(paid_bushels * price_dollars_per_bu * 100)::bigint) stored,
  checkoff_cents bigint not null default 0 check (checkoff_cents >= 0),
  discounts_cents bigint not null default 0 check (discounts_cents >= 0),
  net_cents bigint generated always as (round(paid_bushels * price_dollars_per_bu * 100)::bigint - checkoff_cents - discounts_cents) stored,
  payment_due_on date,
  note text check (note is null or length(btrim(note)) between 1 and 4000),
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (id, farm_id),
  check ((grain_load_id is null) <> (grain_contract_delivery_id is null)),
  check (gross_cents >= checkoff_cents + discounts_cents),
  foreign key (grain_load_id, farm_id) references public.grain_loads(id, farm_id) on delete restrict,
  foreign key (grain_contract_delivery_id, farm_id) references public.grain_contract_deliveries(id, farm_id) on delete restrict
);
create index grain_settlements_farm_id_idx on public.grain_settlements (farm_id);
create index grain_settlements_load_farm_idx on public.grain_settlements (grain_load_id, farm_id);
create index grain_settlements_delivery_farm_idx on public.grain_settlements (grain_contract_delivery_id, farm_id);
alter table public.grain_settlements enable row level security;
revoke all on public.grain_settlements from anon, authenticated;
grant select on public.grain_settlements to authenticated;
create policy grain_settlements_select on public.grain_settlements for select to authenticated using (public.can_read_private_financials(farm_id));

create table public.grain_settlement_payments (
  id uuid primary key,
  farm_id uuid not null references public.farms(id) on delete cascade,
  grain_settlement_id uuid not null,
  paid_on date not null,
  amount_cents bigint not null check (amount_cents > 0),
  payment_kind text not null default 'payment' check (payment_kind in ('advance','payment')),
  note text check (note is null or length(btrim(note)) between 1 and 4000),
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (id, farm_id),
  foreign key (grain_settlement_id, farm_id) references public.grain_settlements(id, farm_id) on delete restrict
);
create index grain_settlement_payments_farm_id_idx on public.grain_settlement_payments (farm_id);
create index grain_settlement_payments_settlement_farm_idx on public.grain_settlement_payments (grain_settlement_id, farm_id);
alter table public.grain_settlement_payments enable row level security;
revoke all on public.grain_settlement_payments from anon, authenticated;
grant select on public.grain_settlement_payments to authenticated;
create policy grain_settlement_payments_select on public.grain_settlement_payments for select to authenticated using (public.can_read_private_financials(farm_id));

create trigger farm_access_epoch_guard before insert or update or delete on public.grain_settlements for each row execute function public.guard_row_farm_access_epoch();
create trigger farm_access_epoch_guard before insert or update or delete on public.grain_settlement_payments for each row execute function public.guard_row_farm_access_epoch();

create function public.refuse_settled_grain_load_void() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if old.voided_at is null and new.voided_at is not null and (
    exists (select 1 from public.grain_settlements s where s.farm_id=old.farm_id and s.grain_load_id=old.id)
    or exists (select 1 from public.grain_contract_deliveries d join public.grain_settlements s on s.farm_id=d.farm_id and s.grain_contract_delivery_id=d.id where d.farm_id=old.farm_id and d.grain_load_id=old.id)
  ) then raise exception 'This load has a settlement or payment record and cannot be voided.'; end if;
  return new;
end $$;
revoke all on function public.refuse_settled_grain_load_void() from public, anon, authenticated;
create trigger grain_load_refuse_settled_void before update of voided_at on public.grain_loads for each row execute function public.refuse_settled_grain_load_void();
create function public.save_grain_settlement(p_farm_id uuid, p_settlement jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_id uuid := (p_settlement->>'id')::uuid;
  v_load_id uuid := nullif(p_settlement->>'grain_load_id', '')::uuid;
  v_delivery_id uuid := nullif(p_settlement->>'grain_contract_delivery_id', '')::uuid;
  v_on date := (p_settlement->>'settled_on')::date;
  v_wet numeric := (p_settlement->>'wet_bushels')::numeric;
  v_dry numeric := (p_settlement->>'dry_bushels')::numeric;
  v_paid numeric := (p_settlement->>'paid_bushels')::numeric;
  v_price numeric := (p_settlement->>'price_dollars_per_bu')::numeric;
  v_checkoff numeric := coalesce((p_settlement->>'checkoff_cents')::numeric,0);
  v_discounts numeric := coalesce((p_settlement->>'discounts_cents')::numeric,0);
  v_gross bigint;
  v_due date := nullif(p_settlement->>'payment_due_on', '')::date;
  v_note text := nullif(btrim(p_settlement->>'note'), '');
  v_load public.grain_loads%rowtype;
  v_delivery public.grain_contract_deliveries%rowtype;
  v_existing public.grain_settlements%rowtype;
  v_limit numeric;
  v_used numeric;
  v_dry_used numeric;
begin
  if auth.uid() is null or public.request_uses_service_role() or not public.can_edit_farm(p_farm_id) or not public.can_read_private_financials(p_farm_id) then raise exception 'you do not have permission to record a grain settlement'; end if;
  perform public.assert_current_farm_access_epoch(p_farm_id);
  if v_checkoff <> trunc(v_checkoff) or v_discounts <> trunc(v_discounts)
    or v_checkoff not between 0 and 9007199254740991 or v_discounts not between 0 and 9007199254740991
    then raise exception 'deductions must be whole cents'; end if;
  if v_wet <> round(v_wet,2) or v_dry <> round(v_dry,2) or v_paid <> round(v_paid,2) or v_price <> round(v_price,4)
     or v_price::text in ('NaN','Infinity') or v_wet::text in ('NaN','Infinity') or v_dry::text in ('NaN','Infinity') or v_paid::text in ('NaN','Infinity')
     then raise exception 'use two decimals for bushels and up to four for dollars per bushel'; end if;
  if v_id is null or ((v_load_id is null) = (v_delivery_id is null)) or v_on is null or v_wet is null or v_wet <= 0 or v_dry is null or v_dry <= 0 or v_dry > v_wet or v_paid is null or v_paid < 0 or v_paid > v_dry or v_price is null or v_price < 0 or v_checkoff < 0 or v_discounts < 0 or length(coalesce(v_note, '')) > 4000 then raise exception 'check the settlement fields'; end if;
  v_gross := round(v_paid * v_price * 100)::bigint;
  if v_gross > 9007199254740991 then raise exception 'settlement too large'; end if;
  if v_gross < v_checkoff + v_discounts then raise exception 'checkoff and discounts cannot exceed the settlement'; end if;
  if v_load_id is not null then
    select * into v_load from public.grain_loads where id=v_load_id and farm_id=p_farm_id and voided_at is null for update;
    if not found then raise exception 'that load does not belong to this farm or was voided'; end if;
    if v_load.sale_kind is null or v_load.sale_kind not in ('sale','delayed_pricing') then raise exception 'only a buyer sale or delayed-pricing load can receive a settlement'; end if;
    v_limit := v_load.net_bushels;
  else
    select * into v_delivery from public.grain_contract_deliveries where id=v_delivery_id and farm_id=p_farm_id for update;
    if not found then raise exception 'that delivery does not belong to this farm'; end if;
    select * into v_load from public.grain_loads where id=v_delivery.grain_load_id and farm_id=p_farm_id and voided_at is null for update;
    if v_delivery.grain_load_id is not null and (not found or (v_load.sale_kind is not null and v_load.sale_kind <> 'contract')) then raise exception 'that contract delivery is unavailable'; end if;
    v_limit := v_delivery.bushels;
  end if;
  select * into v_existing from public.grain_settlements where id=v_id for update;
  if found then
    if v_existing.farm_id=p_farm_id and v_existing.grain_load_id is not distinct from v_load_id and v_existing.grain_contract_delivery_id is not distinct from v_delivery_id and v_existing.settled_on=v_on and v_existing.wet_bushels=v_wet and v_existing.dry_bushels=v_dry and v_existing.paid_bushels=v_paid and v_existing.price_dollars_per_bu=v_price and v_existing.checkoff_cents=v_checkoff and v_existing.discounts_cents=v_discounts and v_existing.payment_due_on is not distinct from v_due and v_existing.note is not distinct from v_note then return to_jsonb(v_existing); end if;
    raise exception 'FARM_RX_SETTLEMENT_ID_REUSED';
  end if;
  select coalesce(sum(wet_bushels),0), coalesce(sum(dry_bushels),0) into v_used,v_dry_used from public.grain_settlements where farm_id=p_farm_id and ((v_load_id is not null and grain_load_id=v_load_id) or (v_delivery_id is not null and grain_contract_delivery_id=v_delivery_id));
  if v_used + v_wet > v_limit + 0.000001 then raise exception 'settled bushels cannot exceed the load or delivery'; end if;
  insert into public.grain_settlements (id,farm_id,grain_load_id,grain_contract_delivery_id,settled_on,wet_bushels,dry_bushels,paid_bushels,price_dollars_per_bu,checkoff_cents,discounts_cents,payment_due_on,note,created_by)
  values (v_id,p_farm_id,v_load_id,v_delivery_id,v_on,v_wet,v_dry,v_paid,v_price,v_checkoff,v_discounts,v_due,v_note,auth.uid()) returning * into v_existing;
  return to_jsonb(v_existing);
end $$;
revoke all on function public.save_grain_settlement(uuid,jsonb) from public,anon;
grant execute on function public.save_grain_settlement(uuid,jsonb) to authenticated;

create function public.save_grain_settlement_payment(p_farm_id uuid, p_payment jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_id uuid := (p_payment->>'id')::uuid;
  v_settlement_id uuid := (p_payment->>'grain_settlement_id')::uuid;
  v_on date := (p_payment->>'paid_on')::date;
  v_amount numeric := (p_payment->>'amount_cents')::numeric;
  v_kind text := coalesce(nullif(p_payment->>'payment_kind',''),'payment');
  v_note text := nullif(btrim(p_payment->>'note'), '');
  v_settlement public.grain_settlements%rowtype;
  v_existing public.grain_settlement_payments%rowtype;
  v_paid bigint;
begin
  if auth.uid() is null or public.request_uses_service_role() or not public.can_edit_farm(p_farm_id) or not public.can_read_private_financials(p_farm_id) then raise exception 'you do not have permission to record a grain payment'; end if;
  perform public.assert_current_farm_access_epoch(p_farm_id);
  if v_id is null or v_settlement_id is null or v_on is null or v_amount is null or v_amount <= 0 or v_amount <> trunc(v_amount) or v_kind not in ('advance','payment') or length(coalesce(v_note,'')) > 4000 then raise exception 'check the payment fields'; end if;
  select * into v_settlement from public.grain_settlements where id=v_settlement_id and farm_id=p_farm_id for update;
  if not found then raise exception 'that settlement does not belong to this farm'; end if;
  select * into v_existing from public.grain_settlement_payments where id=v_id for update;
  if found then
    if v_existing.farm_id=p_farm_id and v_existing.grain_settlement_id=v_settlement_id and v_existing.paid_on=v_on and v_existing.amount_cents=v_amount and v_existing.payment_kind=v_kind and v_existing.note is not distinct from v_note then return to_jsonb(v_existing); end if;
    raise exception 'FARM_RX_PAYMENT_ID_REUSED';
  end if;
  select coalesce(sum(amount_cents),0) into v_paid from public.grain_settlement_payments where farm_id=p_farm_id and grain_settlement_id=v_settlement_id;
  if v_paid + v_amount > v_settlement.net_cents then raise exception 'payments cannot exceed the settlement balance'; end if;
  insert into public.grain_settlement_payments(id,farm_id,grain_settlement_id,paid_on,amount_cents,payment_kind,note,created_by) values(v_id,p_farm_id,v_settlement_id,v_on,v_amount,v_kind,v_note,auth.uid()) returning * into v_existing;
  return to_jsonb(v_existing);
end $$;
revoke all on function public.save_grain_settlement_payment(uuid,jsonb) from public,anon;
grant execute on function public.save_grain_settlement_payment(uuid,jsonb) to authenticated;

create or replace function public.save_grain_load(p_farm_id uuid, p_load jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
  v_existing public.grain_loads%rowtype;
  v_saved public.grain_loads%rowtype;
  v_crop public.crop_assignments%rowtype;
  v_bin public.grain_bins%rowtype;
  v_contract public.grain_contracts%rowtype;
  v_origin_kind text;
  v_destination_kind text;
  v_origin_bin uuid;
  v_origin_crop uuid;
  v_destination_bin uuid;
  v_destination_contract uuid;
  v_destination_buyer text;
  v_truck_equipment uuid;
  v_truck_name text;
  v_commodity text;
  v_crop_year integer;
  v_lot_commodity text;
  v_on_hand_lots integer;
  v_replay_year integer;
  v_crop_year_default integer;
  v_lot_matches integer;
  v_replay_commodity text;
  v_load_date date;
  v_gross numeric;
  v_tare numeric;
  v_net numeric;
  v_moisture numeric;
  v_ticket text;
  v_photo text;
  v_notes text;
  v_effect_bin_out boolean;
  v_effect_bin_in boolean;
  v_effect_delivery boolean;
  v_effect_harvest boolean;
  v_sale_kind text;
  v_allow_over boolean;
  v_movement_note text;
begin
  if auth.uid() is null
     or public.request_uses_service_role()
     or not public.can_edit_farm(p_farm_id)
     or not public.can_read_private_financials(p_farm_id) then
    raise exception 'you do not have permission to record a load for this farm';
  end if;

  v_id := (p_load->>'id')::uuid;
  v_load_date := (p_load->>'load_date')::date;
  v_origin_kind := nullif(btrim(p_load->>'origin_kind'), '');
  v_destination_kind := nullif(btrim(p_load->>'destination_kind'), '');
  v_origin_bin := (p_load->>'origin_grain_bin_id')::uuid;
  v_origin_crop := (p_load->>'origin_crop_assignment_id')::uuid;
  v_destination_bin := (p_load->>'destination_grain_bin_id')::uuid;
  v_destination_contract := (p_load->>'destination_grain_contract_id')::uuid;
  v_destination_buyer := nullif(btrim(p_load->>'destination_buyer'), '');
  v_truck_equipment := (p_load->>'truck_equipment_id')::uuid;
  v_truck_name := nullif(btrim(p_load->>'truck_name'), '');
  v_commodity := nullif(btrim(p_load->>'commodity_id'), '');
  v_crop_year := (p_load->>'crop_year')::integer;
  v_gross := (p_load->>'gross_lbs')::numeric;
  v_tare := (p_load->>'tare_lbs')::numeric;
  v_net := (p_load->>'net_bushels')::numeric;
  v_moisture := (p_load->>'moisture_pct')::numeric;
  v_ticket := nullif(btrim(p_load->>'ticket_number'), '');
  v_photo := nullif(btrim(p_load->>'photo_path'), '');
  v_notes := nullif(btrim(p_load->>'notes'), '');
  v_effect_bin_out := coalesce((p_load->>'effect_bin_out')::boolean, false);
  v_effect_bin_in := coalesce((p_load->>'effect_bin_in')::boolean, false);
  v_effect_delivery := coalesce((p_load->>'effect_contract_delivery')::boolean, false);
  v_effect_harvest := coalesce((p_load->>'effect_harvest')::boolean, false);
  v_sale_kind := nullif(btrim(p_load->>'sale_kind'), '');
  if v_sale_kind is null and v_destination_kind = 'contract' then v_sale_kind := 'contract'; end if;
  if v_sale_kind is null and v_destination_kind = 'bin' then v_sale_kind := 'storage'; end if;
  v_allow_over := coalesce((p_load->>'allow_overdelivery')::boolean, false);

  if v_id is null then raise exception 'a load must carry its own id'; end if;
  if v_load_date is null then raise exception 'a load needs the date it was hauled'; end if;
  if v_net is null or v_net <= 0 then raise exception 'net bushels must be greater than zero'; end if;
  if v_origin_kind is null or v_origin_kind not in ('bin', 'field') then
    raise exception 'a load must say whether the grain came from a bin or a field';
  end if;
  if v_destination_kind is null or v_destination_kind not in ('buyer', 'contract', 'bin') then
    raise exception 'a load must say where the grain went';
  end if;
  if v_truck_equipment is not null and v_truck_name is not null then
    raise exception 'name the truck or pick one from equipment, not both';
  end if;

  -- The origin decides the commodity and the crop year. Nothing else may.
  if v_origin_kind = 'field' then
    if v_origin_crop is null then raise exception 'pick the field crop this load came from'; end if;
    select * into v_crop from public.crop_assignments
      where id = v_origin_crop and farm_id = p_farm_id;
    if not found then raise exception 'that field crop does not belong to this farm'; end if;
    if v_commodity is not null and v_commodity is distinct from v_crop.commodity_id then
      raise exception 'this load says % but the field crop is %', v_commodity, v_crop.commodity_id;
    end if;
    if v_crop_year is not null and v_crop_year is distinct from v_crop.crop_year then
      raise exception 'this load says crop year % but the field crop is %', v_crop_year, v_crop.crop_year;
    end if;
    v_commodity := v_crop.commodity_id;
    v_crop_year := v_crop.crop_year;
    v_origin_bin := null;
  else
    if v_origin_bin is null then raise exception 'pick the bin this load came from'; end if;
    -- Both bins, in id order, before anything is decided. A bin-to-bin transfer locks its origin
    -- here and its destination when the bin-in movement is appended; without this, A-to-B and
    -- B-to-A would each hold the other's next lock. See lock_farm_bins for the module's order.
    perform public.lock_farm_bins(p_farm_id, array_remove(array[v_origin_bin, v_destination_bin], null));
    -- LD-4 repair (Codex P1 on 35d7bdb): FOR UPDATE, and it is not decoration. append_bin_movement
    -- locks this same row before it touches a balance, so taking the lock here puts this function's
    -- lot decision and that movement inside one serialised window. Without it, another truck's
    -- movement can commit between the read below and the write, and the crop year this load is
    -- filed under would be decided against a bin that had already changed.
    select * into v_bin from public.grain_bins where id = v_origin_bin and farm_id = p_farm_id for update;
    if not found then raise exception 'that bin does not belong to this farm'; end if;

    -- LD-4 repair (Codex P1 on da028bf, corrected on 2e7e6d4): a retry after a lost response has to
    -- return the ticket the first attempt already committed. LD-1 guaranteed that and LD-4 broke it
    -- for one case -- a one-lot bin hauled to exactly zero -- because the retry finds no lot with
    -- anything left in it and is refused seventy lines before the replay check it needed to reach.
    --
    -- This lookup sits AFTER the lock above, and that placement is the whole point. Before the
    -- lock, a retry overlapping a slow first attempt could read "no such ticket", wait on the lock
    -- while the first call committed and emptied the lot, and then fail the zero-lot check anyway.
    -- Reading it inside the serialised window means the ticket the first call wrote is visible.
    --
    -- Nothing is taken on trust: the stored lot must still be one the bin has a record of, and the
    -- field-by-field replay comparison below still decides same ticket or reused id.
    if v_crop_year is null then
      select crop_year, commodity_id into v_replay_year, v_replay_commodity
        from public.grain_loads where id = v_id and farm_id = p_farm_id;
      if found then
        v_crop_year := v_replay_year;
        if v_commodity is null then v_commodity := v_replay_commodity; end if;
      end if;
    end if;

    -- LD-4: the bin's lots, not its baseline. Until now this branch read bin_inventory alone, so a
    -- bin filled only by a load's own bin-in effect had no baseline and could not be an origin at
    -- all, and a bin holding carry-over under a newer crop could only ever be hauled as the older
    -- year. LD-3 made that visible to the farmer -- it shows free bushels of a year this function
    -- would then refuse to move -- and LD-2 added the crop_year column that makes the lots
    -- enumerable. Movements with no crop year join no lot, exactly as LD-3's figures treat them,
    -- so they are excluded here rather than silently assigned to whichever year is being hauled.
    --
    -- ONE read, not two. Counting the lots and then selecting the single one was two statements,
    -- and under read committed the second sees a newer snapshot than the first: the count could
    -- say one while the select returned two. A plain SELECT INTO over two rows takes whichever
    -- arrives first, so the load would be filed under a crop year nobody chose -- the exact silent
    -- guess this whole initiative exists to prevent. The aggregate below cannot disagree with
    -- itself, and max() is the single lot's own value precisely when the count is one.
    select count(*), max(lots.commodity_id), max(lots.crop_year)
      into v_on_hand_lots, v_lot_commodity, v_crop_year_default
      from public.bin_lots(p_farm_id, v_origin_bin) lots
     where lots.crop_year is not null and lots.bushels > 0.000001;

    if v_crop_year is null then
      -- Nothing chosen, so default only when the bin holds a single lot. That is the amendment's
      -- rule word for word, and it is why a farmer hauling out of a one-crop bin still taps
      -- nothing: the common case is unchanged.
      if v_on_hand_lots = 0 then
        raise exception 'that bin holds no crop with a crop year, so Farm Rx cannot tell which crop year this load is';
      end if;
      if v_on_hand_lots > 1 then
        raise exception 'this bin holds more than one crop year, so pick which one this load came from';
      end if;
      v_crop_year := v_crop_year_default;
    else
      -- A chosen lot has to be one the bin has a record of. Whether the bin still holds enough of
      -- it is append_bin_movement's question, asked under a row lock at the moment the movement is
      -- written. Answering it a second time here would be a second evaluator of one fact, and the
      -- two could disagree -- so this checks only that the lot is real.
      -- LD-4 repair (Codex P1 on c0e40a3): a lot is a commodity IN a crop year, which is this
      -- initiative's first rule, and this lookup was keyed on the year alone. A bin that held 2025
      -- soybeans and was later reused for 2025 corn has a record of both, and "order by bushels
      -- desc" quietly picked whichever had more -- so a ticket for the emptied soybeans would have
      -- been stamped corn. The commodity travels with the choice now, and an unnamed commodity is
      -- refused rather than guessed when the year alone does not settle it.
      -- bin_lots returns inventory and transaction history including zero balances.
      -- LD-4 assertion 10b replays the final 1,200 bu and verifies one movement.
      select count(distinct lots.commodity_id), max(lots.commodity_id)
        into v_lot_matches, v_lot_commodity
        from public.bin_lots(p_farm_id, v_origin_bin) lots
       where lots.crop_year = v_crop_year
         and (v_commodity is null or lots.commodity_id = v_commodity);
      if v_lot_matches = 0 then
        raise exception 'this bin has no record of the % crop', v_crop_year;
      end if;
      if v_lot_matches > 1 then
        raise exception 'this bin has held more than one crop in %, so this load has to say which one', v_crop_year;
      end if;
    end if;

    if v_commodity is not null and v_commodity is distinct from v_lot_commodity then
      raise exception 'this bin holds % , not %', v_lot_commodity, v_commodity;
    end if;
    v_commodity := v_lot_commodity;
    v_origin_crop := null;
  end if;

  if v_sale_kind is not null and v_sale_kind not in ('sale','contract','storage','delayed_pricing') then
    raise exception 'choose whether this load is a sale, contract delivery, storage transfer, or delayed-pricing load';
  end if;
  if (v_sale_kind = 'contract' and v_destination_kind <> 'contract')
     or (v_sale_kind = 'storage' and v_destination_kind not in ('bin','buyer'))
     or (v_sale_kind in ('sale','delayed_pricing') and v_destination_kind <> 'buyer') then
    raise exception 'this load classification does not match its destination';
  end if;
  if v_commodity is null then raise exception 'a load needs the crop it is carrying'; end if;
  if v_crop_year is null then raise exception 'a load needs the crop year it is carrying'; end if;

  if v_destination_kind = 'contract' then
    if v_destination_contract is null then raise exception 'pick the contract this load went against'; end if;
    select * into v_contract from public.grain_contracts
      where id = v_destination_contract and farm_id = p_farm_id;
    if not found then raise exception 'that contract does not belong to this farm'; end if;
    if v_contract.commodity_id is distinct from v_commodity then
      raise exception 'that contract is for %, and this load is %', v_contract.commodity_id, v_commodity;
    end if;
    if v_contract.crop_year is distinct from v_crop_year then
      raise exception 'that contract is for the % crop, and this load is the % crop', v_contract.crop_year, v_crop_year;
    end if;
    v_destination_bin := null;
    v_destination_buyer := null;
  elsif v_destination_kind = 'bin' then
    if v_destination_bin is null then raise exception 'pick the bin this load went into'; end if;
    v_destination_contract := null;
    v_destination_buyer := null;
  else
    if v_destination_buyer is null then raise exception 'name the buyer or elevator this load went to'; end if;
    v_destination_bin := null;
    v_destination_contract := null;
  end if;

  -- An effect the load's shape cannot reach is a bug in the caller, not a silent no-op. The
  -- table carries the same rules as check constraints; these say it in farmer language first.
  if v_effect_bin_out and v_origin_kind <> 'bin' then
    raise exception 'this load did not come out of a bin, so it cannot take bushels out of one';
  end if;
  if v_effect_bin_in and v_destination_kind <> 'bin' then
    raise exception 'this load did not go into a bin, so it cannot put bushels into one';
  end if;
  if v_effect_delivery and v_destination_kind <> 'contract' then
    raise exception 'this load did not go against a contract, so it cannot record a delivery';
  end if;
  if v_effect_harvest and v_origin_kind <> 'field' then
    raise exception 'this load did not come off a field, so it cannot count toward a harvest';
  end if;

  select * into v_existing from public.grain_loads where id = v_id for update;
  if found then
    if v_existing.farm_id = p_farm_id
       and v_existing.load_date = v_load_date
       and v_existing.origin_kind = v_origin_kind
       and v_existing.origin_grain_bin_id is not distinct from v_origin_bin
       and v_existing.origin_crop_assignment_id is not distinct from v_origin_crop
       and v_existing.destination_kind = v_destination_kind
       and v_existing.destination_buyer is not distinct from v_destination_buyer
       and v_existing.destination_grain_contract_id is not distinct from v_destination_contract
       and v_existing.destination_grain_bin_id is not distinct from v_destination_bin
       and v_existing.commodity_id = v_commodity
       and v_existing.crop_year = v_crop_year
       and v_existing.truck_equipment_id is not distinct from v_truck_equipment
       and v_existing.truck_name is not distinct from v_truck_name
       and v_existing.gross_lbs is not distinct from v_gross
       and v_existing.tare_lbs is not distinct from v_tare
       and v_existing.moisture_pct is not distinct from v_moisture
       and v_existing.ticket_number is not distinct from v_ticket
       and v_existing.photo_path is not distinct from v_photo
       and v_existing.notes is not distinct from v_notes
       and v_existing.sale_kind is not distinct from v_sale_kind
       and v_existing.net_bushels = v_net
       and v_existing.effect_bin_out = v_effect_bin_out
       and v_existing.effect_bin_in = v_effect_bin_in
       and v_existing.effect_contract_delivery = v_effect_delivery
       and v_existing.effect_harvest = v_effect_harvest then
      return to_jsonb(v_existing);
    end if;
    raise exception using errcode = 'P0001', message = 'FARM_RX_LOAD_ID_REUSED';
  end if;

  -- Existing unclassified tickets remain readable and exactly replayable. Never guess
  -- whether a new buyer delivery changed ownership.
  if v_destination_kind = 'buyer' and v_sale_kind is null then
    raise exception 'classify the buyer load as sold, delayed pricing or warehouse storage';
  end if;

  insert into public.grain_loads (
    id, farm_id, load_date, truck_equipment_id, truck_name,
    origin_kind, origin_grain_bin_id, origin_crop_assignment_id,
    destination_kind, destination_buyer, destination_grain_contract_id, destination_grain_bin_id,
    commodity_id, crop_year, gross_lbs, tare_lbs, net_bushels, moisture_pct, sale_kind,
    ticket_number, photo_path, notes,
    effect_bin_out, effect_bin_in, effect_contract_delivery, effect_harvest,
    created_by
  ) values (
    v_id, p_farm_id, v_load_date, v_truck_equipment, v_truck_name,
    v_origin_kind, v_origin_bin, v_origin_crop,
    v_destination_kind, v_destination_buyer, v_destination_contract, v_destination_bin,
    v_commodity, v_crop_year, v_gross, v_tare, v_net, v_moisture, v_sale_kind,
    v_ticket, v_photo, v_notes,
    v_effect_bin_out, v_effect_bin_in, v_effect_delivery, v_effect_harvest,
    auth.uid()
  ) returning * into v_saved;

  v_movement_note := case
    when v_ticket is not null then format('Scale ticket %s', v_ticket)
    else 'Recorded from a load'
  end;

  -- The effects, each through the path that already guards it. A refusal from any of these
  -- aborts the whole save, so the ticket and its effects are one all-or-nothing write.
  if v_effect_bin_out then
    perform public.append_bin_movement(p_farm_id, jsonb_build_object(
      'id', gen_random_uuid(),
      'grain_bin_id', v_origin_bin,
      'direction', 'out',
      'bushels', v_net,
      'commodity_id', v_commodity,
      'crop_year', v_crop_year,
      'occurred_on', v_load_date,
      'note', v_movement_note,
      'source_kind', 'grain_load',
      'grain_load_id', v_id
    ));
  end if;

  if v_effect_bin_in then
    perform public.append_bin_movement(p_farm_id, jsonb_build_object(
      'id', gen_random_uuid(),
      'grain_bin_id', v_destination_bin,
      'direction', 'in',
      'bushels', v_net,
      'commodity_id', v_commodity,
      'crop_year', v_crop_year,
      'occurred_on', v_load_date,
      'note', v_movement_note,
      'source_kind', 'grain_load',
      'grain_load_id', v_id
    ));
  end if;

  if v_effect_delivery then
    perform public.record_grain_contract_delivery(p_farm_id, jsonb_build_object(
      'id', gen_random_uuid(),
      'grain_contract_id', v_destination_contract,
      'bushels', v_net,
      'delivered_on', v_load_date,
      'note', v_movement_note,
      'grain_load_id', v_id,
      'allow_overdelivery', v_allow_over
    ));
  end if;

  -- The harvest effect writes nothing. It is the flag on the row above, and the figure Harvest
  -- and Fields show is derived from it at read time. See the header of this migration.

  return to_jsonb(v_saved);
end $$;

revoke all on function public.save_grain_load(uuid, jsonb) from public, anon;
grant execute on function public.save_grain_load(uuid, jsonb) to authenticated;
