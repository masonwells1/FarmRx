-- A cash bid is useful when an elevator gives only the delivered cash price.
-- Keep basis unknown instead of inventing a zero basis.
alter table public.cash_bids alter column basis drop not null;

alter table public.cash_bids
  add constraint cash_bids_cash_or_basis_check
  check (cash_price is not null or basis is not null);
