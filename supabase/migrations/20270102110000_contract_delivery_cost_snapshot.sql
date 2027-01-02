-- Remember the quoted hauling and delivery rate on each sale contract.
alter table public.grain_contracts
  add column delivery_cost_per_bushel numeric(12, 6);

alter table public.grain_contracts
  add constraint grain_contracts_delivery_cost_per_bushel_check
  check (delivery_cost_per_bushel is null or
    (delivery_cost_per_bushel >= 0 and delivery_cost_per_bushel < 'Infinity'::numeric));
