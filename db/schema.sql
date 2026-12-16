-- piggypal — Postgres schema
-- Generated from docs/03, docs/04, docs/05, docs/06. Keep in sync with those
-- docs if either changes — this file is the executable source of truth for
-- local dev; the docs are the source of truth for *why*.

-- ── Budgeting domain (docs/03, docs/10, docs/11, docs/12) ──────────────────

-- An account is a payment-method identity only — no currency, no goal.
-- Currency is chosen per transaction (see below), independently of which
-- account it's on; a single account's balance can span several currencies
-- at once (accounts.balancesFor sums by transaction currency). Goals are
-- tracked per category via `budgets`, not per account — docs/11 (account
-- savings goals) is superseded, see docs/10 D-note.
create table accounts (
  id                 uuid primary key,
  user_id            uuid not null,
  institution        text,    -- nullable, free text ("TD", "Itaú", "Wise") —
                               -- grouping/display only, no FK — see docs/12
  name               text not null,
  kind               text not null default 'checking',  -- checking | credit | cash | savings
  archived           boolean not null default false,  -- see docs/12; mirrors categories.archived
  owner_user_id      uuid,  -- whose payment instrument this is —
                               -- docs/24 D110. Nullable as of docs/48's
                               -- profile-linked-account feature: null
                               -- means "shared/joint, no default payer,"
                               -- a real deliberate state going forward,
                               -- not a legacy gap (every row had a real
                               -- value before this — see
                               -- db/migrations/2026-08-30-accounts-
                               -- owner-nullable.sql). Not a sync-partition
                               -- key like user_id (which stays as-is
                               -- pending docs/24's broader household_id
                               -- migration, not done here) — a real
                               -- per-row fact, shown in the UI only once a
                               -- household has 2+ members. No explicit
                               -- `references users(id)`, matching
                               -- user_id's own convention above — users
                               -- is defined later in this file's
                               -- server-only section, kept decoupled from
                               -- the sync-domain tables.
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create table categories (
  id          text not null,      -- NOT uuid — docs/24's household-merge
                                   -- design deliberately gives every seed
                                   -- category a fixed, human-readable slug
                                   -- id ("cat-food", seed.ts) shared across
                                   -- every install, so two independently-
                                   -- seeded devices dedupe by id on merge
                                   -- instead of duplicating. accounts/
                                   -- transactions/budgets keep real
                                   -- crypto.randomUUID() ids — categories
                                   -- is the one deliberate exception. A
                                   -- uuid column here 500s on the very
                                   -- first sync upload of seed data — see
                                   -- docs/45.
  user_id     uuid not null,
  name        text not null,
  kind        text not null default 'expense',   -- expense | income
  parent_id   text,                              -- nullable; exactly 2
                                                   -- levels, enforced
                                                   -- app-side only — see
                                                   -- docs/14 D70
  icon        text,                              -- emoji or icon key
  sort_order  int not null default 0,
  archived    boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  -- docs/46 D162 — composite, not a bare `id primary key`: the fixed
  -- slug above is only unique *within one person's own devices* by
  -- design (that's the whole point of the dedup-on-merge mechanism), but
  -- a bare `id` primary key made it unique *globally*, across every
  -- unrelated account on the deployment — confirmed as a real bug, not
  -- theoretical, see db/migrations/2026-08-24-categories-composite-key.sql.
  primary key (user_id, id),
  foreign key (user_id, parent_id) references categories (user_id, id)
);

-- docs/57 D207 — a scheduled payment is a *rule* (rent, tuition, a lease,
-- a 10x card installment plan), never a stored list of future rows:
-- upcoming occurrences are projected on-device at read time (D206), and a
-- real transactions row exists only once an occurrence is posted. Defined
-- before transactions because transactions.schedule_id references it.
create table scheduled_payments (
  id                uuid primary key,
  user_id           uuid not null,
  name              text not null,              -- "Rent", "Civic lease", "TV 10x"
  account_id        uuid references accounts(id),
  category_id       text,                       -- text, not uuid — see categories.id
  amount_cents      bigint not null,            -- signed like transactions; per
                                                -- occurrence, or the plan TOTAL
                                                -- when kind = 'installment' (D211)
  amount_mode       text not null default 'fixed',  -- fixed | estimated
  currency          char(3) not null,
  merchant          text,
  note              text,
  paid_by_user_id   uuid not null,
  kind              text not null default 'recurring',  -- recurring | installment
  freq              text not null,              -- weekly | monthly | yearly
  interval_count    int  not null default 1,    -- every N freq units
  anchor_date       date not null,              -- first occurrence in Flowtab (local date)
  occurrence_count  int,                        -- installments in the whole plan; null = open-ended
  end_date          date,                       -- null = open-ended
  start_index       int  not null default 1,    -- number of the anchor_date occurrence
                                                -- (a plan already partly paid before Flowtab)
  auto_post         boolean not null default false,
  paused            boolean not null default false,
  archived          boolean not null default false,
  deleted_at        timestamptz,                -- docs/57 D217 — soft delete, like transactions
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  to_account_id     uuid references accounts(id),  -- docs/82 phase 4: set = a scheduled
                                                -- transfer from account_id to here (no
                                                -- category/merchant, amount never signed);
                                                -- posting writes a transfers row
  premium_source_id uuid,                       -- docs/86 INS-D19 — a scheduled premium
                                                -- posts tagged with its plan (FK below)
  foreign key (user_id, category_id) references categories (user_id, id),
  -- A deleted rule is exempt, so an account merge can retire a rule whose
  -- two sides became one account.
  constraint scheduled_payments_transfer_accounts check (
    to_account_id is null
    or (account_id is not null and (deleted_at is not null or to_account_id <> account_id))
  ),
  constraint scheduled_payments_transfer_amount check (to_account_id is null or amount_cents >= 0)
);

create table transactions (
  id           uuid primary key,
  user_id      uuid not null,
  account_id   uuid references accounts(id),  -- nullable — docs/50: NULL exactly
                                    -- when this purchase is split across 2+
                                    -- accounts, its per-account amounts held
                                    -- in transaction_splits below instead.
                                    -- Populated for every ordinary
                                    -- transaction exactly as before.
  category_id  text,   -- nullable: uncategorized inbox; text, not uuid — see categories.id above
  amount_cents bigint not null,                  -- negative = expense, positive = income
  currency     char(3) not null default 'CAD',   -- the purchase's own currency, chosen
                                                  -- independently of the account at entry
                                                  -- time — accounts don't have a currency
                                                  -- of their own — see docs/10
  occurred_at  timestamp not null,  -- local wall-clock date+time, no timezone —
                                     -- matches how every other date in this
                                     -- schema is treated as "what the user means",
                                     -- not a UTC instant
  note         text,
  merchant     text,    -- nullable, free text ("Costco", "Uber") — display/
                         -- grouping only, no FK, same shape as
                         -- accounts.institution — see docs/15
  source       text not null default 'manual',   -- manual | ai | import | schedule
  ai_raw       text,                             -- original utterance, if source = 'ai'
  deleted_at   timestamptz,
  paid_by_user_id     uuid not null,  -- whose money this was — mutable,
                                       -- editable any time — docs/24 D110
  created_by_user_id  uuid not null,  -- who logged the row — set once at
                                       -- insert, never patched after —
                                       -- docs/24 D110. Deliberately not the
                                       -- same column: see docs/24 for why.
  schedule_id         uuid references scheduled_payments(id),  -- docs/57 —
                                       -- set only on a posted occurrence,
                                       -- whose id is then uuidv5(schedule_id
                                       -- + occurrence_date) (D208)
  occurrence_date     date,           -- the projected date this row fulfils
  private_to_profile_id uuid,         -- docs/77 — NULL = shared with the
                                       -- household; set = "Only me", synced
                                       -- only to that profile's devices
  patient_profile_id  uuid,           -- docs/86 INS-D18 — who was treated: a profile or a dependent (INS-D26)
  premium_source_id   uuid,           -- docs/86 INS-D19 — a premium for this plan (FK below)
  refund_of_transaction_id uuid references transactions(id),  -- docs/90 R-D1 — the purchase it refunds
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  -- docs/46 D162 — composite, matching categories' own composite key
  -- above; see that table's comment for why a bare `references
  -- categories(id)` isn't correct.
  foreign key (user_id, category_id) references categories (user_id, id)
);

-- docs/50 — a purchase split across 2+ accounts: transactions.amount_cents
-- stays the total unconditionally, and its account_id is NULL exactly when
-- 2+ rows here reference it. Supersedes docs/49 D180's split_group_id
-- (advisory, no FK, sibling transactions rows) — that design let a
-- purchase's shared fields (category/date/note/merchant) silently diverge
-- per-leg, confirmed as a real bug against real data, not just in theory.
-- Here, shared fields exist exactly once (on the parent transactions row),
-- so they can't diverge by construction; only the per-account amount
-- breakdown lives here. A real FK to transactions(id), deliberately unlike
-- split_group_id's advisory column — safe because a split row is only ever
-- created by editing an already-uploaded transaction, never at initial
-- insert (see docs/50), so the parent's own PUT is always queued, and
-- eventually applied, before any child PUT referencing it — api/src/
-- sync/routes.ts's existing PUT-before-DELETE ordering needs no changes.
-- No deleted_at of its own — soft-delete stays on the parent only; a
-- soft-deleted parent's split rows are simply excluded wherever balances
-- are computed, same as any other soft-deleted transaction's data.
create table transaction_splits (
  id             uuid primary key,
  user_id        uuid not null,
  transaction_id uuid not null references transactions(id),
  account_id     uuid not null references accounts(id),
  amount_cents   bigint not null,
  private_to_profile_id uuid,              -- docs/77 — copy of its transaction's,
                                           -- kept by the upload handler only
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

-- docs/82 D337 — transfers between the user's own accounts. Own table, not
-- a kind of transaction, so spending code never sees them. Amounts positive,
-- the side gives the direction; each side its own currency (docs/10).
-- Fees are separate expenses (D338).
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
  import_source_id       text,
  created_by_user_id     uuid not null,
  private_to_profile_id  uuid,
  schedule_id            uuid references scheduled_payments(id),  -- docs/82 phase 4: a posted scheduled
  occurrence_date        date,                    -- transfer; id = uuidv5(schedule_id + date), docs/57 D208
  deleted_at             timestamptz,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  check (from_account_id <> to_account_id),
  -- T-D6: same currency on both sides means one amount.
  check (from_currency <> to_currency or from_amount_cents = to_amount_cents)
);

-- docs/86 INS-D12 — a health plan (docs/88 BEN-D9: a coverage source; an
-- employer benefit later). Shared with the household like accounts.
create table coverage_sources (
  id                 uuid primary key,
  user_id            uuid not null,
  name               text not null,
  kind               text not null default 'insurance' check (kind in ('insurance', 'benefit')),
  holder_profile_id  uuid,          -- whose plan it is; no FK, like paid_by_user_id
  plan_type          text not null default 'health'   -- docs/86 INS-D22
    check (plan_type in ('health', 'car', 'home', 'travel', 'pet', 'other', 'employer')),  -- docs/91
  category_ids       jsonb not null default '[]'::jsonb  -- INS-D23: the categories
    check (jsonb_typeof(category_ids) = 'array'),       -- it covers (a group = all its children)
  archived           boolean not null default false,
  deleted_at         timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

-- docs/86 INS-D26 — children and pets: patients only, never payers.
create table dependents (
  id          uuid primary key,
  user_id     uuid not null,
  name        text not null,
  kind        text not null default 'child' check (kind in ('child', 'pet')),
  archived    boolean not null default false,
  deleted_at  timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- docs/86 INS-D13 — what a plan covered on one expense: at the counter
-- (info only) or a claim (claimed -> received | denied). Currency is
-- always the expense's (INS-D5). INS-D14: a received claim links to its
-- own deposit record.
create table transaction_coverages (
  id                            uuid primary key,
  user_id                       uuid not null,
  transaction_id                uuid not null references transactions(id),
  source_id                     uuid not null references coverage_sources(id),
  kind                          text not null check (kind in ('counter', 'claim')),
  amount_cents                  bigint not null check (amount_cents >= 0),
  status                        text check (status in ('claimed', 'received', 'denied')),
  claimed_on                    date,
  deductible_cents              bigint check (deductible_cents >= 0),  -- INS-D24, info only
  reimbursement_transaction_id  uuid unique references transactions(id),
  note                          text,
  private_to_profile_id         uuid,   -- docs/77 — copy of its transaction's,
                                        -- kept by the upload handler only
  deleted_at                    timestamptz,
  created_at                    timestamptz not null default now(),
  updated_at                    timestamptz not null default now(),
  constraint transaction_coverages_status check (
    (kind = 'counter' and status is null and reimbursement_transaction_id is null)
    or (kind = 'claim' and status is not null)
  ),
  constraint transaction_coverages_received check (
    reimbursement_transaction_id is null or status = 'received'
  )
);

-- coverage_sources is created after transactions/scheduled_payments, so
-- their premium FKs are added here.
alter table transactions add foreign key (premium_source_id) references coverage_sources(id);
alter table scheduled_payments add foreign key (premium_source_id) references coverage_sources(id);


create table budgets (
  id           uuid primary key,
  user_id      uuid not null,
  category_id  text not null,  -- text, not uuid — see categories.id above
  month        date not null,                    -- always first of month, e.g. 2026-08-01
  currency     char(3) not null default 'CAD',    -- budgets are per currency, not just per
                                                   -- category/month — see docs/10
  amount_cents bigint not null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (user_id, category_id, month, currency),
  foreign key (user_id, category_id) references categories (user_id, id) -- docs/46 D162
);

-- Per-user learning vocab for the AI entry pipeline (docs/04). Synced to
-- device like the tables above so Tier 1's on-device parser benefits too.
create table category_keywords (
  id           text not null,     -- NOT uuid, same reason as categories.id
                                    -- above — seed.ts's keywords also use
                                    -- fixed slug ids ("ckw-1"), and D5's
                                    -- client-generated-id convention means
                                    -- there's no case where this table
                                    -- needs a server-generated id either —
                                    -- see docs/45.
  user_id      uuid not null,
  category_id  text not null,  -- text, not uuid — see categories.id above
  keyword      text not null,
  hits         int not null default 1,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (user_id, category_id, keyword),
  -- docs/46 D162 — composite, same reasoning as categories itself: a bare
  -- `id primary key` would be globally unique across every unrelated
  -- account, not just within one person's own devices.
  primary key (user_id, id),
  foreign key (user_id, category_id) references categories (user_id, id)
);

-- docs/48 D175 — one row per real person sharing this account. `id` is
-- deliberately not a fresh server-generated id: it's the same uuid
-- app/src/lib/identity.ts's getLocalUserId() already produces client-side
-- (and, for the account owner specifically, is literally users.id itself
-- — see that table's own comment below), so this table is purely
-- additive — no existing transactions.paid_by_user_id/created_by_user_id
-- or accounts.owner_user_id needs rewriting to adopt it. No `references
-- users(id)`, same reasoning as accounts.owner_user_id above — this is a
-- sync-domain table, decoupled from the server-only auth tables.
create table profiles (
  id           uuid primary key,
  user_id      uuid not null,
  display_name text not null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  deleted_at   timestamptz,               -- docs/71 D252: removed from the household, history kept
  has_pin      boolean not null default false, -- docs/77 D299: set by the api only
  -- docs/77 D304: the last PIN reset done from somewhere other than this
  -- person's own verified device, shown to them until dismissed. api only.
  pin_reset_at     timestamptz,
  pin_reset_by     uuid,                    -- acting profile (self = emailed code)
  pin_reset_device text,                    -- that device's label
  -- docs/83 D321: mirrors users.owner_profile_id, kept by the triggers
  -- below; uploads can't write it. Synced so the apps know the owner.
  is_owner     boolean not null default false,
  unique (user_id, id)                      -- target of users_owner_profile_fkey
);

-- docs/48 D176 — one row per physical device. `id` reuses
-- identity.ts's existing getDeviceId() (already generated on every
-- device for refresh-token tracking, docs/05 D12/D13) rather than a new
-- identity. Synced like profiles above so any device can see every
-- other device in the household, not just its own.
create table devices (
  id           uuid primary key,
  user_id      uuid not null,
  profile_id   uuid not null references profiles(id),
  label        text not null,
  last_seen_at timestamptz not null default now(),
  created_at   timestamptz not null default now(),
  -- Every other synced table has this — api/src/sync/routes.ts's generic
  -- PUT/PATCH upsert unconditionally appends `updated_at = now()` for
  -- any table, not just the ones that "need" it for a UI recency display
  -- (docs/46 D170's original reason for adding it elsewhere). Missing
  -- here at first — see db/migrations/2026-08-30-devices-add-updated-at.sql.
  updated_at   timestamptz not null default now()
);

-- Indexes the sync + app queries will lean on
create index on transactions (refund_of_transaction_id) where refund_of_transaction_id is not null;  -- docs/90
create index on transactions (user_id, occurred_at desc);
create index on transactions (user_id, category_id, occurred_at);
create index on transaction_splits (user_id, transaction_id);
create index on transaction_splits (user_id, account_id);
create index on transfers (user_id, occurred_at desc);
create index on transfers (from_account_id);
create index on transfers (to_account_id);
create index on transfers (private_to_profile_id) where private_to_profile_id is not null;
create index on transfers (schedule_id) where schedule_id is not null;
create index on coverage_sources (user_id);
create index on dependents (user_id);
create index on transaction_coverages (user_id);
create index on transaction_coverages (transaction_id);
create index on transaction_coverages (source_id);
create index on transaction_coverages (private_to_profile_id) where private_to_profile_id is not null;
create index on scheduled_payments (to_account_id) where to_account_id is not null;
create index on budgets      (user_id, month);
create index on scheduled_payments (user_id);
create index on transactions (schedule_id) where schedule_id is not null;
create index on devices      (user_id, profile_id);
create index on transactions (private_to_profile_id) where private_to_profile_id is not null;

-- ── Auth (docs/05) — server-only, not part of the sync buckets above ───────

create table users (
  id          uuid primary key,          -- == the client's local user_id on first sign-up
  email       text not null unique,
  created_at  timestamptz not null default now(),
  -- docs/83 D320: the owner's profile, created with the account in the
  -- same transaction. Checked at commit, so an account can never be left
  -- without one. Usually == id, but not always (migrated accounts).
  owner_profile_id uuid not null,
  constraint users_owner_profile_fkey foreign key (id, owner_profile_id)
    references profiles (user_id, id) deferrable initially deferred
);

-- docs/83 D321/D322 — profiles.is_owner always mirrors users.owner_profile_id,
-- and the owner's profile can't be removed (only account deletion does).
create or replace function profiles_owner_flag() returns trigger language plpgsql as $$
begin
  new.is_owner := exists (select 1 from users where id = new.user_id and owner_profile_id = new.id);
  if new.is_owner and new.deleted_at is not null then
    raise exception 'The account owner''s profile can''t be removed' using errcode = 'check_violation';
  end if;
  return new;
end $$;

create trigger profiles_owner_flag
  before insert or update on profiles
  for each row execute function profiles_owner_flag();

create or replace function users_owner_sync() returns trigger language plpgsql as $$
begin
  update profiles set is_owner = (id = new.owner_profile_id)
   where user_id = new.id and is_owner <> (id = new.owner_profile_id);
  return null;
end $$;

create trigger users_owner_sync
  after insert or update of owner_profile_id on users
  for each row execute function users_owner_sync();

create table magic_links (
  id           uuid primary key default gen_random_uuid(),
  email        text not null,
  token_hash   text not null,             -- sha256(token); the token itself is never stored
  expires_at   timestamptz not null,       -- issued_at + 15 min
  consumed_at  timestamptz,
  code_hash    text,                      -- sha256(6-digit code), docs/56 D204; null on pre-D204 rows
  code_attempts int not null default 0    -- wrong-code tries; the row is consumed at 5
);

-- docs/71 D255 (docs/48 D178) — a QR code an already signed-in device
-- shows so a new device can sign in without email. Single-use, minutes
-- long; only the hash is stored.
create table device_link_codes (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references users(id),
  token_hash  text not null unique,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  claimed_at  timestamptz
);

create table refresh_tokens (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references users(id),
  device_id     uuid not null,             -- client-generated, persisted locally
  token_hash    text not null,
  created_at    timestamptz not null default now(),
  expires_at    timestamptz not null,       -- created_at + 60 days, slides on rotation
  revoked_at    timestamptz,
  replaced_by   uuid references refresh_tokens(id)
);

-- docs/72 D260 — one row per deleted account: only the random id and
-- when, so other household devices can be told the account is gone.
-- Removed again if the same id signs up anew.
-- docs/77 D299 — server-only, never synced. A profile's PIN (scrypt
-- "salt:hash") with its failed-attempt lock, and which profile each
-- device's session was verified as: the source of the profile_id claim
-- in that device's tokens.
create table profile_pins (
  profile_id      uuid primary key references profiles(id) on delete cascade,
  user_id         uuid not null,
  pin_hash        text not null,
  failed_attempts int not null default 0,
  locked_until    timestamptz,
  updated_at      timestamptz not null default now(),
  -- docs/77 D302: the owner's emailed reset code (hashed), 15 min, 5 tries
  reset_code_hash       text,
  reset_code_expires_at timestamptz,
  reset_code_attempts   int not null default 0
);

create table device_profiles (
  user_id     uuid not null,
  device_id   uuid not null,
  profile_id  uuid not null,
  verified_at timestamptz not null default now(),
  primary key (user_id, device_id)
);

create table deleted_accounts (
  user_id     uuid primary key,
  deleted_at  timestamptz not null default now()
);

-- ── Billing (docs/06) — server-only ─────────────────────────────────────────

create table subscriptions (
  user_id                 uuid primary key references users(id),
  stripe_customer_id      text not null,
  stripe_subscription_id  text,
  status                  text not null,   -- trialing | active | past_due | canceled | incomplete
  current_period_end      timestamptz,
  updated_at              timestamptz not null default now()
);

-- ── Migration tracking (docs/58 D220) ───────────────────────────────────────

-- One row per db/migrations/*.sql already applied; api/src/migrate.ts runs
-- whatever is missing at api startup. This file already contains every
-- migration below, so a fresh database starts with all of them marked.
-- When you add a migration, update this file to match AND add its filename
-- here, or a fresh database would try to apply it a second time.
create table schema_migrations (
  filename   text primary key,
  applied_at timestamptz not null default now()
);

insert into schema_migrations (filename) values
  ('2026-08-22-categories-id-text.sql'),
  ('2026-08-24-categories-composite-key.sql'),
  ('2026-08-30-accounts-owner-nullable.sql'),
  ('2026-08-30-devices-add-updated-at.sql'),
  ('2026-08-30-drop-split-group-id.sql'),
  ('2026-08-30-profiles-and-devices.sql'),
  ('2026-08-30-transaction-splits-and-nullable-account.sql'),
  ('2026-08-30-transactions-split-group-id.sql'),
  ('2026-09-29-magic-links-code.sql'),
  ('2026-10-08-scheduled-payments.sql'),
  ('2026-10-09-scheduled-payments-deleted-at.sql'),
  ('2026-10-14-household-management.sql'),
  ('2026-10-15-deleted-accounts.sql'),
  ('2026-10-26-private-records.sql'),
  ('2026-10-27-pin-recovery.sql'),
  ('2026-11-10-account-owner.sql'),
  ('2026-12-10-transfers.sql'),
  ('2026-12-12-scheduled-transfers.sql'),
  ('2026-12-14-health-insurance.sql'),
  ('2026-12-14-insurance-plan-types.sql'),
  ('2026-12-15-refunds.sql'),
  ('2026-12-15-dependents.sql'),
  ('2026-12-16-employer-plans.sql');
