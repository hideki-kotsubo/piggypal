-- docs/82 D337 — transfers between the user's own accounts, in their own
-- table rather than as a kind of transaction, so nothing that reads
-- transactions (budgets, Insights, trend, Inbox, category totals) can
-- count a transfer as spending or income.
--
-- One row, two sides. Amounts are stored zero or positive (zero only for a
-- blank record still being typed, like transactions; docs/23 removes it); the side says the
-- direction (from loses, to gains). Each side has its own currency
-- (docs/10's never-convert rule, T-D3); same-currency sides are kept equal
-- by the app (T-D6). Fees are separate expenses, never part of a transfer
-- (D338).
--
-- Purely additive: a new, empty table. The `powersync` publication is FOR
-- ALL TABLES, so it replicates without touching it. Restart PowerSync after
-- the api release so the new streams in sync-config.yaml load.

begin;

create table transfers (
  id                     uuid primary key,
  user_id                uuid not null,
  from_account_id        uuid not null references accounts(id),
  from_amount_cents      bigint not null check (from_amount_cents >= 0),
  from_currency          char(3) not null,
  to_account_id          uuid not null references accounts(id),
  to_amount_cents        bigint not null check (to_amount_cents >= 0),
  to_currency            char(3) not null,
  occurred_at            timestamp not null,
  note                   text,
  source                 text not null default 'manual',  -- manual | import
  import_source_id       text,      -- docs/81: the source file's own id, so a re-import skips it
  created_by_user_id     uuid not null,
  private_to_profile_id  uuid,      -- docs/77 "Only me", checked by the upload handler
  deleted_at             timestamptz,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  check (from_account_id <> to_account_id),
  -- T-D6: same currency on both sides means one amount.
  check (from_currency <> to_currency or from_amount_cents = to_amount_cents)
);

create index on transfers (user_id, occurred_at desc);
create index on transfers (from_account_id);
create index on transfers (to_account_id);
create index on transfers (private_to_profile_id) where private_to_profile_id is not null;

commit;
