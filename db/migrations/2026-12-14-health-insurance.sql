-- docs/86 — health insurance: plans, coverage on an expense, claims whose
-- reimbursement is its own record, patient, premiums, health categories.
-- All of docs/86's schema in one migration (INS-D21), so the later phases
-- are app-only releases.
--
-- Purely additive: two new, empty tables and nullable/defaulted columns.
-- The `powersync` publication is FOR ALL TABLES, so the new tables
-- replicate without touching it. Restart PowerSync after the api release
-- so the new streams in sync-config.yaml load.

begin;

-- INS-D12 — a plan (docs/88 BEN-D9 calls them coverage sources: an
-- insurance plan now, an employer benefit later). Shared with the
-- household like accounts; never private.
create table coverage_sources (
  id                 uuid primary key,
  user_id            uuid not null,
  name               text not null,
  kind               text not null default 'insurance' check (kind in ('insurance', 'benefit')),
  holder_profile_id  uuid,          -- whose plan it is; no FK, like paid_by_user_id
  archived           boolean not null default false,
  deleted_at         timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create index on coverage_sources (user_id);

-- INS-D13 — what a plan covered on one expense: at the counter (info
-- only, no money moves) or a claim (claimed -> received | denied). The
-- currency is always the expense's (INS-D5), so there's no column for it.
create table transaction_coverages (
  id                            uuid primary key,
  user_id                       uuid not null,
  transaction_id                uuid not null references transactions(id),
  source_id                     uuid not null references coverage_sources(id),
  kind                          text not null check (kind in ('counter', 'claim')),
  amount_cents                  bigint not null check (amount_cents >= 0),
  status                        text check (status in ('claimed', 'received', 'denied')),
  claimed_on                    date,
  -- INS-D14 — the deposit record created when a claim is received.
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
create index on transaction_coverages (user_id);
create index on transaction_coverages (transaction_id);
create index on transaction_coverages (source_id);
create index on transaction_coverages (private_to_profile_id) where private_to_profile_id is not null;

-- INS-D18 — who was treated; INS-D19 — a premium is an expense tagged
-- with its plan, and a scheduled premium posts already tagged.
alter table transactions
  add column patient_profile_id uuid,
  add column premium_source_id  uuid references coverage_sources(id);
alter table scheduled_payments
  add column premium_source_id  uuid references coverage_sources(id);

-- INS-D17 — health categories show the Insurance section. The starter
-- Health group and its four children are health from day one.
alter table categories
  add column is_health boolean not null default false;
update categories
   set is_health = true
 where id in ('cat-health', 'cat-health-medical', 'cat-health-dental', 'cat-health-pharmacy', 'cat-health-vision');

commit;
