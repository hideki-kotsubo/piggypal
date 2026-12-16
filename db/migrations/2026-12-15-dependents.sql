-- docs/86 INS-D26 — children and pets who can be a patient on an expense
-- but never pay, log, sign in or own anything. Shared with the household,
-- like coverage_sources. transactions.patient_profile_id holds either a
-- profile id or one of these ids (it has no foreign key, like
-- paid_by_user_id), so no column changes there.
begin;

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

create index on dependents (user_id);

commit;
