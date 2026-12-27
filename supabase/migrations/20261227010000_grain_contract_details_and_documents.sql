-- Additive contract fields. Prices still use the existing contract columns and validation rules.
alter table public.grain_contracts
  add column sale_date date,
  add column futures_month date,
  add column pricing_deadline date,
  add column delivery_location text,
  add column fee_cents integer not null default 0,
  add column marketing_type text,
  add column minimum_price numeric(12, 6),
  add column deferred_payment_date date,
  add column landlord_name text,
  add column landlord_share_pct numeric(5, 2);

alter table public.grain_contracts
  add constraint grain_contracts_futures_month_check
    check (futures_month is null or extract(day from futures_month) = 1),
  add constraint grain_contracts_delivery_location_check
    check (delivery_location is null or length(btrim(delivery_location)) between 1 and 200),
  add constraint grain_contracts_fee_cents_check
    check (fee_cents >= 0),
  add constraint grain_contracts_marketing_type_check
    check (marketing_type is null or marketing_type in ('delayed_price', 'minimum_price', 'deferred_payment')),
  add constraint grain_contracts_minimum_price_check
    check (minimum_price is null or (minimum_price >= 0
      and (cash_price is null or cash_price + premium_cents_per_bu / 100.0 >= minimum_price))),
  add constraint grain_contracts_landlord_name_check
    check (landlord_name is null or length(btrim(landlord_name)) between 1 and 200),
  add constraint grain_contracts_landlord_share_check
    check (
      (landlord_name is null and landlord_share_pct is null)
      or (landlord_name is not null and landlord_share_pct is not null and landlord_share_pct > 0 and landlord_share_pct < 100)
    ),
  add constraint grain_contracts_marketing_terms_check
    check (
      (marketing_type is distinct from 'minimum_price' or (contract_type = 'forward_cash' and minimum_price is not null))
      and (marketing_type is distinct from 'delayed_price' or contract_type = 'forward_cash')
      and (marketing_type is distinct from 'deferred_payment' or (cash_price is not null and deferred_payment_date is not null))
      and (marketing_type is not distinct from 'deferred_payment' or deferred_payment_date is null)
      and (marketing_type is not distinct from 'minimum_price' or minimum_price is null)
    );

alter table public.grain_contracts
  drop constraint grain_contracts_price_by_type,
  add constraint grain_contracts_price_by_type
    check (
      (contract_type = 'cash_spot' and cash_price is not null)
      or (contract_type = 'forward_cash' and (cash_price is not null or coalesce(marketing_type, '') in ('delayed_price', 'minimum_price')))
      or (contract_type = 'basis' and basis is not null)
      or (contract_type = 'hta' and futures_price is not null)
    );

-- The firm-offer fill is a second contract-entry path, so it must persist the same
-- contract terms atomically with marking the offer filled.
create or replace function public.fill_firm_offer(
  p_offer_id uuid,
  p_contract jsonb,
  p_local_date date default null
) returns jsonb
language plpgsql
security invoker
set search_path = public, auth
as $$
declare
  v_offer public.firm_offers%rowtype;
  v_contract public.grain_contracts%rowtype;
  v_day date := case when abs(p_local_date - current_date) <= 1 then p_local_date else current_date end;
  v_start date;
  v_type public.grain_contract_type;
  v_cash numeric;
  v_futures numeric;
  v_basis numeric;
begin
  if auth.uid() is null or p_offer_id is null or jsonb_typeof(p_contract) <> 'object' then
    raise exception 'authentication, an offer, and contract details are required';
  end if;

  select * into v_offer from public.firm_offers where id = p_offer_id for update;
  if not found then raise exception 'firm offer was not found'; end if;
  if not public.can_edit_farm(v_offer.farm_id) or not public.can_read_private_financials(v_offer.farm_id) then raise exception 'you do not have permission to edit this farm'; end if;
  if not public.request_has_farm_access_epoch(v_offer.farm_id) then raise exception 'reload the farm before filling this offer'; end if;
  if v_offer.status = 'filled' and v_offer.filled_contract_id is not null then
    select * into v_contract from public.grain_contracts where id = v_offer.filled_contract_id;
    if not found then raise exception 'filled offer is missing its contract'; end if;
    return jsonb_build_object('contract', to_jsonb(v_contract), 'offer', to_jsonb(v_offer));
  end if;
  if v_offer.status <> 'open' then raise exception 'firm offer is no longer open'; end if;
  if v_offer.expires_on is not null and v_offer.expires_on < v_day then
    raise exception 'firm offer has expired';
  end if;

  -- Re-read the agreed terms under the offer lock. A stale draft must not fill a changed offer.
  if v_offer.contract_month ~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])$' then
    v_start := (v_offer.contract_month || '-01')::date;
  end if;
  if v_offer.offer_type = 'cash' then
    v_type := case when v_start > v_day then 'forward_cash' else 'cash_spot' end;
    v_cash := v_offer.price;
  elsif v_offer.offer_type = 'hta' then
    v_type := 'hta';
    v_futures := v_offer.price;
  else
    v_type := 'basis';
    v_basis := v_offer.basis;
  end if;
  -- The fill form explicitly shows partial fills and overages. Require the original
  -- quantity and revision for adjustments so another editor cannot change the offer underneath it.
  if p_contract ? 'expected_offer_updated_at' or (p_contract->>'bushels')::numeric is distinct from v_offer.bushels then
    if (p_contract->>'expected_offer_updated_at')::timestamptz is distinct from v_offer.updated_at
      or (p_contract->>'offered_bushels')::numeric is distinct from v_offer.bushels then
      raise exception 'contract terms do not match the saved firm offer';
    end if;
  end if;
  if btrim(p_contract->>'buyer') is distinct from btrim(v_offer.buyer)
    or (p_contract->>'bushels')::numeric <> round((p_contract->>'bushels')::numeric,2)
    or p_contract->>'contract_type' is distinct from v_type::text
    or (p_contract->>'cash_price')::numeric is distinct from v_cash
    or (p_contract->>'futures_price')::numeric is distinct from v_futures
    or (p_contract->>'basis')::numeric is distinct from v_basis
    or coalesce(p_contract->>'marketing_type','') not in ('','deferred_payment') then
    raise exception 'contract terms do not match the saved firm offer';
  end if;

  insert into public.grain_contracts (
    id, farm_id, crop_year, commodity_id, operating_entity_id, enterprise_label,
    contract_type, buyer, bushels, futures_price, basis, cash_price,
    delivery_start, delivery_end, contract_number, premium_cents_per_bu, notes,
    sale_date, futures_month, pricing_deadline, delivery_location, fee_cents,
    marketing_type, minimum_price, deferred_payment_date, landlord_name, landlord_share_pct,
    firm_offer_id
  ) values (
    coalesce(nullif(p_contract ->> 'id', '')::uuid, gen_random_uuid()),
    v_offer.farm_id, v_offer.crop_year, v_offer.commodity_id,
    v_offer.operating_entity_id, v_offer.enterprise_label,
    v_type, btrim(v_offer.buyer), (p_contract->>'bushels')::numeric, v_futures, v_basis, v_cash,
    nullif(p_contract ->> 'delivery_start', '')::date,
    nullif(p_contract ->> 'delivery_end', '')::date,
    nullif(p_contract ->> 'contract_number', ''),
    coalesce(nullif(p_contract ->> 'premium_cents_per_bu', '')::numeric, 0),
    nullif(p_contract ->> 'notes', ''),
    case when p_contract ? 'sale_date' then nullif(p_contract ->> 'sale_date', '')::date else v_day end,
    nullif(p_contract ->> 'futures_month', '')::date,
    nullif(p_contract ->> 'pricing_deadline', '')::date,
    nullif(btrim(p_contract ->> 'delivery_location'), ''),
    coalesce(nullif(p_contract ->> 'fee_cents', '')::integer, 0),
    nullif(p_contract ->> 'marketing_type', ''),
    nullif(p_contract ->> 'minimum_price', '')::numeric,
    nullif(p_contract ->> 'deferred_payment_date', '')::date,
    nullif(btrim(p_contract ->> 'landlord_name'), ''),
    nullif(p_contract ->> 'landlord_share_pct', '')::numeric,
    p_offer_id
  ) on conflict (firm_offer_id) where firm_offer_id is not null do nothing
  returning * into v_contract;

  if not found then select * into v_contract from public.grain_contracts where firm_offer_id = p_offer_id; end if;
  if not found then raise exception 'could not create the firm-offer contract'; end if;

  -- A partial fill closes this offer. As in FirmOffers, the unsold remainder only
  -- becomes a new pending offer when the farmer confirms the buyer still holds it.
  update public.firm_offers
  set status = 'filled', filled_contract_id = v_contract.id, updated_at = now()
  where id = v_offer.id
  returning * into v_offer;

  return jsonb_build_object('contract', to_jsonb(v_contract), 'offer', to_jsonb(v_offer));
end;
$$;

create table public.grain_contract_attachments (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references public.farms(id) on delete cascade,
  grain_contract_id uuid not null,
  object_path text not null unique,
  file_name text not null check (length(btrim(file_name)) between 1 and 255),
  content_type text not null check (content_type in ('application/pdf', 'image/jpeg', 'image/png')),
  size_bytes integer not null check (size_bytes between 1 and 15728640),
  upload_state text not null default 'uploading' check (upload_state in ('uploading', 'ready', 'removing')),
  created_at timestamptz not null default now(),
  unique (grain_contract_id),
  foreign key (grain_contract_id, farm_id)
    references public.grain_contracts(id, farm_id) on delete restrict,
  constraint grain_contract_attachments_object_path_check
    check (object_path = farm_id::text || '/' || grain_contract_id::text || '/' || id::text ||
      case content_type when 'application/pdf' then '.pdf' when 'image/jpeg' then '.jpg' else '.png' end)
);
create index grain_contract_attachments_farm_id_idx on public.grain_contract_attachments (farm_id);
create index grain_contract_attachments_contract_farm_idx on public.grain_contract_attachments (grain_contract_id, farm_id);

alter table public.grain_contract_attachments enable row level security;
revoke all on public.grain_contract_attachments from anon;
grant select, insert, delete on public.grain_contract_attachments to authenticated;
grant update (upload_state) on public.grain_contract_attachments to authenticated;
create policy grain_contract_attachments_select
  on public.grain_contract_attachments for select to authenticated
  using (public.can_read_private_financials(farm_id));
create policy grain_contract_attachments_insert
  on public.grain_contract_attachments for insert to authenticated
  with check (upload_state = 'uploading' and public.can_edit_farm(farm_id) and public.can_read_private_financials(farm_id));
create policy grain_contract_attachments_update
  on public.grain_contract_attachments for update to authenticated
  using (public.can_edit_farm(farm_id) and public.can_read_private_financials(farm_id))
  with check (public.can_edit_farm(farm_id) and public.can_read_private_financials(farm_id));
create policy grain_contract_attachments_delete
  on public.grain_contract_attachments for delete to authenticated
  using (public.can_edit_farm(farm_id) and public.can_read_private_financials(farm_id));

-- Only publish a reserved file after storage confirms it. A lost response can be retried
-- while the reservation still exists. The same farm-scoped storage read is used for cleanup.
create function public.guard_grain_document_state()
returns trigger language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  has_file boolean;
begin
  select exists (select 1 from storage.objects where bucket_id = 'farm-rx-grain-contracts'
    and name = old.object_path) into has_file;
  if tg_op = 'DELETE' then
    if old.upload_state = 'ready' or has_file then raise exception 'finish document removal first'; end if;
    return old;
  end if;
  if old.upload_state = 'uploading' and new.upload_state = 'ready' and has_file then return new; end if;
  if old.upload_state = 'ready' and new.upload_state = 'removing' then return new; end if;
  raise exception 'invalid contract document transition or missing upload';
end;
$$;
revoke all on function public.guard_grain_document_state() from public, anon, authenticated;
create trigger grain_contract_document_state
before update or delete on public.grain_contract_attachments
for each row execute function public.guard_grain_document_state();

create trigger farm_access_epoch_guard
before insert or update or delete on public.grain_contract_attachments
for each row execute function public.guard_row_farm_access_epoch();
create trigger grain_contract_attachments_prevent_farm_move
before update on public.grain_contract_attachments
for each row execute function public.prevent_farm_id_change();

create function public.request_has_farm_access_epoch(target_farm_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.assert_current_farm_access_epoch(target_farm_id);
  return true;
exception when sqlstate 'P0001' then
  return false;
end;
$$;
revoke all on function public.request_has_farm_access_epoch(uuid) from public, anon;
grant execute on function public.request_has_farm_access_epoch(uuid) to authenticated;

-- Fail on a name collision. Never adopt an existing bucket with unknown visibility.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('farm-rx-grain-contracts', 'farm-rx-grain-contracts', false, 15728640, array['application/pdf', 'image/jpeg', 'image/png']);

create policy farm_rx_grain_contract_docs_select
  on storage.objects for select to authenticated
  using (
    bucket_id = 'farm-rx-grain-contracts'
    and exists (
      select 1 from public.grain_contract_attachments a
      where a.object_path = storage.objects.name
        and a.upload_state in ('uploading', 'ready', 'removing')
        and public.can_read_private_financials(a.farm_id)
        and public.request_has_farm_access_epoch(a.farm_id)
    )
  );
create policy farm_rx_grain_contract_docs_insert
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'farm-rx-grain-contracts'
    and exists (
      select 1 from public.grain_contract_attachments a
      where a.object_path = storage.objects.name
        and a.upload_state = 'uploading'
        and public.can_edit_farm(a.farm_id)
        and public.can_read_private_financials(a.farm_id)
        and public.request_has_farm_access_epoch(a.farm_id)
    )
  );
create policy farm_rx_grain_contract_docs_delete
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'farm-rx-grain-contracts'
    and exists (
      select 1 from public.grain_contract_attachments a
      where a.object_path = storage.objects.name
        and a.upload_state in ('uploading', 'removing')
        and public.can_edit_farm(a.farm_id)
        and public.can_read_private_financials(a.farm_id)
        and public.request_has_farm_access_epoch(a.farm_id)
    )
  );
