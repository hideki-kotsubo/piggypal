import { column, Schema, Table } from '@powersync/web';

// Mirrors db/schema.sql's client-synced tables — excludes users/magic_links/
// refresh_tokens/subscriptions, which docs/05 and docs/06 both describe as
// server-only, never part of the sync buckets.
//
// `user_id`/`household_id` are deliberately omitted from every table below:
// they exist in Postgres purely for sync-bucket partitioning across many
// users, but a single device's local DB only ever holds one user's data —
// there's nothing to partition locally. Add them when the sync phase
// begins, not before.
//
// `owner_user_id`/`paid_by_user_id`/`created_by_user_id` (docs/24 D110)
// are NOT partition keys, though — they're real per-row facts (whose
// account, who paid, who logged it) that are true even in single-device
// local-only mode, so they're here already, populated from
// identity.ts's getLocalUserId(). Not user-visible yet (docs/24: shown
// only once a household has 2+ members) — just laid down now so there's
// nothing to backfill later.
//
// PowerSync auto-adds a TEXT `id` primary key to every table — matches
// D5's client-generated UUIDs, so it's never declared explicitly here.
// Booleans (archived) store as integer 0/1, SQLite's own convention.

// updated_at (all four tables below): docs/46 D170 — Postgres already had
// this; the local schema didn't. Stored as ISO text, same convention as
// occurred_at/deleted_at, not a real local wall-clock semantic like
// occurred_at — pure bookkeeping for the sign-in merge redesign's
// recency display.
const accounts = new Table({
  institution: column.text, // nullable — grouping/display only, see docs/12 D60/D61
  name: column.text,
  kind: column.text, // checking | credit | cash | savings
  archived: column.integer,
  owner_user_id: column.text, // docs/24 D110 — whose payment instrument this is
  updated_at: column.text,
});

const categories = new Table({
  name: column.text,
  kind: column.text, // expense | income
  parent_id: column.text, // nullable — 2-level cap enforced app-side, see docs/14 D70
  icon: column.text,
  sort_order: column.integer,
  archived: column.integer,
  updated_at: column.text,
});

const transactions = new Table(
  {
    account_id: column.text,
    category_id: column.text,
    amount_cents: column.integer,
    currency: column.text,
    occurred_at: column.text, // local date+time, "YYYY-MM-DDTHH:MM:SS", no timezone
    note: column.text,
    merchant: column.text, // nullable, free text — display/grouping only, see docs/15
    source: column.text, // manual | ai | import | schedule
    ai_raw: column.text,
    deleted_at: column.text,
    // docs/24 D110 — paid_by_user_id (mutable, whose money it was) vs
    // created_by_user_id (immutable, who logged it) are deliberately
    // separate columns, not one.
    paid_by_user_id: column.text,
    created_by_user_id: column.text,
    // docs/57 D207 — set only on a posted scheduled-payment occurrence.
    schedule_id: column.text,
    occurrence_date: column.text, // "YYYY-MM-DD"
    private_to_profile_id: column.text, // docs/77 — "Only me"; null = shared
    patient_profile_id: column.text, // docs/86 INS-D18
    premium_source_id: column.text, // docs/86 INS-D19
    refund_of_transaction_id: column.text, // docs/90 R-D1
    updated_at: column.text,
  },
  { indexes: { by_account: ['account_id'], by_category: ['category_id'], by_schedule: ['schedule_id'], by_refund_of: ['refund_of_transaction_id'] } },
);

// docs/57 — recurring/installment rules. Occurrences are projected from
// these at read time (lib/schedules.ts), never stored as rows.
const scheduled_payments = new Table({
  name: column.text,
  account_id: column.text,
  category_id: column.text,
  amount_cents: column.integer, // signed; the plan TOTAL for installments (D211)
  amount_mode: column.text, // fixed | estimated
  currency: column.text,
  merchant: column.text,
  note: column.text,
  paid_by_user_id: column.text,
  kind: column.text, // recurring | installment
  freq: column.text, // weekly | monthly | yearly
  interval_count: column.integer,
  anchor_date: column.text, // "YYYY-MM-DD"
  occurrence_count: column.integer,
  end_date: column.text,
  start_index: column.integer,
  auto_post: column.integer,
  paused: column.integer,
  archived: column.integer,
  deleted_at: column.text, // docs/57 D217
  to_account_id: column.text, // docs/82 phase 4 — set = a scheduled transfer
  premium_source_id: column.text, // docs/86 INS-D19
  updated_at: column.text,
});

// docs/50 — the per-account amount breakdown when a transaction is split
// across 2+ accounts (that transaction's own account_id is then NULL, see
// the transactions Table's account_id comment in db/schema.sql). Real FK
// to transactions(id) server-side; locally just a plain column like every
// other id reference in this file.
const transaction_splits = new Table(
  {
    transaction_id: column.text,
    account_id: column.text,
    amount_cents: column.integer,
    updated_at: column.text,
  },
  { indexes: { by_transaction: ['transaction_id'], by_account: ['account_id'] } },
);

// docs/82 D337 — transfers between own accounts. Own table, not a kind of
// transaction (see db/schema.sql).
const transfers = new Table(
  {
    from_account_id: column.text,
    from_amount_cents: column.integer,
    from_currency: column.text,
    to_account_id: column.text,
    to_amount_cents: column.integer,
    to_currency: column.text,
    occurred_at: column.text,
    note: column.text,
    source: column.text, // manual | import
    import_source_id: column.text,
    created_by_user_id: column.text,
    private_to_profile_id: column.text,
    schedule_id: column.text, // docs/82 phase 4 — a posted scheduled transfer
    occurrence_date: column.text,
    deleted_at: column.text,
    updated_at: column.text,
  },
  { indexes: { by_from: ['from_account_id'], by_to: ['to_account_id'], by_schedule: ['schedule_id'] } },
);

// docs/86 INS-D12/INS-D13 — health plans, and what they covered on each
// expense. A coverage row's "Only me" copy is server-kept, like
// transaction_splits', so it isn't a local column.
const coverage_sources = new Table({
  name: column.text,
  kind: column.text, // insurance | benefit
  holder_profile_id: column.text,
  plan_type: column.text, // docs/86 INS-D22
  category_ids: column.text, // INS-D23 — JSON array of category ids
  archived: column.integer,
  deleted_at: column.text,
  updated_at: column.text,
});

// docs/86 INS-D26 — children and pets, patients only.
const dependents = new Table({
  name: column.text,
  kind: column.text, // child | pet
  archived: column.integer,
  deleted_at: column.text,
  updated_at: column.text,
});

const transaction_coverages = new Table(
  {
    transaction_id: column.text,
    source_id: column.text,
    kind: column.text, // counter | claim
    amount_cents: column.integer,
    status: column.text, // claimed | received | denied; null for counter
    claimed_on: column.text, // "YYYY-MM-DD"
    deductible_cents: column.integer, // INS-D24
    reimbursement_transaction_id: column.text,
    note: column.text,
    deleted_at: column.text,
    updated_at: column.text,
  },
  { indexes: { by_transaction: ['transaction_id'], by_reimbursement: ['reimbursement_transaction_id'] } },
);

const budgets = new Table(
  {
    category_id: column.text,
    month: column.text,
    currency: column.text,
    amount_cents: column.integer,
    updated_at: column.text,
  },
  { indexes: { by_category_month: ['category_id', 'month'] } },
);

const category_keywords = new Table({
  category_id: column.text,
  keyword: column.text,
  hits: column.integer,
});

// docs/48 D175 — one row per real person sharing this account. `id`
// (PowerSync's auto-added primary key, per the file-level comment above)
// is the same value identity.ts's getLocalUserId() already produces —
// this table is additive, giving that existing id a real name.
const profiles = new Table({
  display_name: column.text,
  updated_at: column.text,
  deleted_at: column.text, // docs/71 D252
  has_pin: column.integer, // docs/77 D299 — written by the api only
  // docs/77 D304 — the last PIN reset done from elsewhere; api only too
  pin_reset_at: column.text,
  pin_reset_by: column.text,
  pin_reset_device: column.text,
  is_owner: column.integer, // docs/83 D321 — kept by the server only
});

// docs/48 D176 — one row per physical device, `id` reusing identity.ts's
// existing getDeviceId(). Synced so every device can see the whole
// household's devices, not just its own.
const devices = new Table({
  profile_id: column.text,
  label: column.text,
  last_seen_at: column.text,
  updated_at: column.text,
});

export const AppSchema = new Schema({
  accounts,
  categories,
  transactions,
  transaction_splits,
  transfers,
  coverage_sources,
  dependents,
  transaction_coverages,
  scheduled_payments,
  budgets,
  category_keywords,
  profiles,
  devices,
});

export type Database = (typeof AppSchema)['types'];
