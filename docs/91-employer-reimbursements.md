# 91 — Work expenses your employer pays back

Status: built 2026-12-16 on `feat/employer-reimbursements`, not released.
From docs/89 item 2 (the user: "build employer reimbursement. Count it
until the money arrives."). Reuses docs/86's plans and claims; no new
table.

## The problem

A work expense you pay yourself (a conference, a taxi, a hotel) comes
back weeks later from your employer. Logged as income, it inflated
income and left the expense in your spending; logged as nothing, your
balance didn't match the bank. It's the same shape as an insurance
claim: paid → claimed → received (or denied).

## Decisions

- **E-D1. An employer is a plan.** A `coverage_sources` row with plan
  type `employer` and kind `benefit` (reserved by docs/88 BEN-D9; the
  app sets the kind from the type). Migration
  `2026-12-16-employer-plans.sql` only widens the plan-type check. It
  has a name, whose employer it is ("Who works there") and the
  categories it covers, like any plan.
- **E-D2. Claims only.** An employer never pays "at the counter", so the
  coverage panel has no Counter/Claim switch, no deductible and no
  patient. A new claim starts at the expense's full amount (editable).
  Picking an employer on a coverage that was "at the counter" turns it
  into a claim.
- **E-D3. Budgets count it until the money arrives** (the user's call,
  2026-12-16). Same rule as insurance (docs/86 INS-D16a) and refunds
  (docs/90 R-D2): the expense counts in full; the reimbursement, its own
  record, lowers the expense's category in the expense's month once it's
  logged. It's never income.
- **E-D4. Same card and list.** The record's card is titled "Work
  reimbursement" when only an employer is involved ("Insurance and
  reimbursement" when both are), and its add row says "Add a claim".
  Employer claims show in Settings → Insurance & reimbursements →
  Pending with insurance claims; the screen and Settings row were
  renamed from "Insurance".
- **E-D5. Starting categories: Travel and Office & Stationery**, when
  they exist. Work expenses vary, so the person adjusts them.
- **E-D6. Employers aren't listed as plans** (the user, 2026-12-16: "it
  seems a bit confusing to consider the company I work for as an
  insurance plan"). The second tab is "Setup" (still `?tab=plans` in the
  URL) with three cards: Insurance plans, Employers, Children and pets.
  "+ Add an employer" opens its own form (Save/Archive employer, "Who
  works there", no Type row); the plan form no longer offers Employer.
  Same `coverage_sources` row underneath.

## Not done

- Batch actions for expense reports: "mark these 5 as claimed" or one
  deposit covering several claims. Each claim is received on its own
  for now (the deposits add up to the payout). Revisit with the
  statement audit (docs/81), which matches one deposit to several.
- An advance from the employer before the expense, or a corporate card.
  A corporate card's charges aren't your money: don't log them, or log
  them on their own account.

## Checks (2026-12-16)

- Migration on the dev database inside a rolled-back transaction: 3/3
  (employer plan accepted, unknown type refused, health still default).
- App: `tsc -b`, 421 unit tests (2 new), lint (only the old warnings).
- Browser check on a temporary dev server, phone size: 26/26 after
  E-D6 (19/19 before) — plan
  form, card title, no switch/deductible/patient, full amount, Pending
  tab, opening the claim, receiving it (out of pocket $0), the
  reimbursement record in the list, no page errors. The earlier
  insurance (29), pending (24), dependents (14), refunds (31) and list
  line (5) checks still pass.
- Not tried: a signed-in device through PowerSync, a phone.
