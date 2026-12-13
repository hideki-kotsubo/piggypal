-- docs/82 phase 4 — scheduled transfers (the monthly card payment).
--
-- A scheduled transfer is a scheduled payment with a destination: when
-- to_account_id is set, the rule moves amount_cents (zero or more, never
-- signed) from account_id to to_account_id, and has no category or
-- merchant. Posting an occurrence writes a transfers row instead of a
-- transaction, with the same deterministic id (uuidv5 of schedule_id +
-- occurrence_date, docs/57 D208) and the same insert-only rule on upload
-- (D215), so the occurrence links back through transfers.schedule_id /
-- occurrence_date exactly as transactions do.
--
-- Purely additive: nullable columns, no backfill. Every existing rule has
-- to_account_id NULL and stays an expense or income. A deleted rule is
-- exempt from the "two different accounts" check, so an account merge
-- that collapses both sides onto one account can retire the rule.

begin;

alter table scheduled_payments
  add column to_account_id uuid references accounts(id),
  add constraint scheduled_payments_transfer_accounts check (
    to_account_id is null
    or (account_id is not null and (deleted_at is not null or to_account_id <> account_id))
  ),
  add constraint scheduled_payments_transfer_amount check (to_account_id is null or amount_cents >= 0);

create index on scheduled_payments (to_account_id) where to_account_id is not null;

alter table transfers
  add column schedule_id uuid references scheduled_payments(id),
  add column occurrence_date date;

create index on transfers (schedule_id) where schedule_id is not null;

commit;
