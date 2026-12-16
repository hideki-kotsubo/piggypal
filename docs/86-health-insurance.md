# 86 — Health insurance: coverage, reimbursements, savings

Status: INS-D1–INS-D11 accepted 2026-12-14 ("we are good to start"),
with a received reimbursement as its own record (INS-D14). Design
INS-D12–INS-D24 written 2026-12-14 on `feat/health-insurance`. **Phase 1
built 2026-12-14 on that branch, not released**: migration
`2026-12-14-health-insurance.sql`, sync streams, upload rules, store,
`lib/spending.ts` (money back nets its category in the expense's month,
INS-D16a), Settings → Health insurance (`InsurancePlansScreen`), the
record screen's Insurance card (`InsuranceCard`), strings in all 8
languages; then generalised to any insurance (INS-D22–D24, second
migration). Checked: upload handler 15/15 + private copies 3/3, second
migration 11/11 (all rolled back on dev), 411 unit tests, browser 29/29
(phone + desktop, not signed in). Not yet: a signed-in device, a phone,
phase 2 (summary, premiums). The list's Type filter now counts a
reimbursement as Expense (docs/90 R-D3). **Pending claims list built
2026-12-15 on `feat/refunds`** (INS-D7, ahead of the rest of phase 2):
Settings → Insurance split into Pending and Plans tabs (`?tab=`,
opens on Pending while something waits), oldest claim
first (by claimed-on date, else the expense's date), plan and days
waiting, total per currency; the Settings row shows "N pending".
`pendingClaims()`/`daysWaiting()` in `lib/insurance.ts`. Browser 25/25,
including a long title keeping the amount whole.

## The ask

The user pays for physio, exams and medicine and gets money back from
health insurance. Example: a physio visit costs 100, insurance covers
80, the user's real cost is 20. The user wants:

- the budget to show the real cost (20),
- to see how much the insurance saved them,
- to keep the "life without the plan" cost (100) visible, since the
  real cost of living depends on keeping the plan.

## The user's cases

- **Two plans.** One the user pays for, and the wife's company plan.
  Either can be used, and one visit can be claimed on both (the first
  plan pays its share, the second plan covers some of the rest).
- **Paid at the counter.** The clinic bills the plan directly, the user
  pays only their share (pays 20).
- **Reimbursed later.** The user pays full price (100), sends a claim,
  and the insurer deposits 80 into a bank account days or weeks later.
- Both happen, sometimes for the same visit: counter discount from one
  plan, then a claim for part of the rest on the other.
- The user pays one plan's premium. For the wife's plan the user
  doesn't know whether her company pays it or it comes out of her pay,
  so "premium not tracked" (INS-D6) must be a normal, first-class state.

## Answers from the user (2026-12-09)

- Show who the patient was: yes ("it would be awesome"). See INS-D10.
- Free tier, not paid. See INS-D11.

## Why the current tools fail

- Logging only 20 is right for balances and budgets but loses the
  savings and the full price.
- Logging 100 and then the 80 deposit as income in **Refunds**
  (`cat-refunds`, kind income) leaves Health at 100 for the month and
  income 80 too high. Categories can't mix kinds, so a deposit can't
  reduce Health.
- Nothing tracks a claim that was sent but not paid yet.

## Three numbers per expense

| | Example | Meaning |
|---|---|---|
| Out of pocket | 20 | Real cost. Budgets, Health total, Insights. |
| Covered | 80 | What the plans paid (at the counter or reimbursed). |
| Full price | 100 | Out of pocket + covered. "Cost without the plans". |

Plan saving over a period = covered − premiums paid for that plan.

## Proposals

- **INS-D1. Insurance plans are a small entity.** (Generalised by
  docs/88 BEN-D9: plans become *coverage sources* of type insurance plan
  or employer benefit; everything below applies to both.) Name, who holds it
  (a household profile, docs/38), optional colour/icon. Archivable,
  never hard-deleted while records reference it. Two plans on day one.

- **INS-D2. The expense amount never changes meaning.** A transaction's
  `amount_cents` is still what left the account at payment time
  (20 at the counter, or 100 before a reimbursement). Balances keep
  working exactly as today.

- **INS-D3. Counter coverage is extra info on the expense.** Optional
  rows "plan X covered N at the counter". No money moves in the user's
  accounts, so no balance or budget impact. Only feeds Covered, Full
  price and savings.

- **INS-D4. A reimbursement is a claim linked to the expense.** States:
  *claimed* (expected amount, no money yet) → *received* (actual amount,
  date, account the deposit went into). The received amount:
  - adds to that account's balance,
  - **reduces the original expense's category** (Health 100 − 80 = 20),
  - is **not income** and never appears in Refunds or income totals.
  If a plan pays less than claimed, the received amount wins.

- **INS-D5. Several coverages per expense, one currency.** One visit
  can have counter coverage from plan A and a claim on plan B. Same
  currency as the expense (docs/10 never-convert rule). The app warns,
  without blocking, if covered > full price.

- **INS-D6. Premiums are normal expenses tagged with a plan.** Usually a
  scheduled payment (docs/57). The tag only feeds the savings maths.
  A plan with no premium recorded (e.g. paid through the wife's
  payroll) shows covered as the saving, labelled "premium not tracked".

- **INS-D7. Insurance summary.** Per plan and total, for a chosen year:
  covered at the counter, reimbursed, premiums, net saving, and the
  full cost of health ("without the plans"). Plus a **pending claims**
  list: claimed, not received, oldest first, with total expected.

- **INS-D8. Entry stays fast.** Normal entry is unchanged. Coverage and
  claims are added in the edit screen (redesigned in docs/87), under an "Insurance" section that
  shows by default only for categories marked as health (user setting
  per category). Voice/typed parsing ("physio 100 insurance paid 80")
  is later, not v1.

- **INS-D9. Generalise D4 later, not now.** The same "money back that
  reduces an expense" link would fix store returns too (Refunds as
  income has the same flaw). Design D4's schema so it can serve both,
  but ship health only.

- **INS-D10. Patient on each health expense.** A household profile
  (docs/48), defaulting to the payer. A person can be added before they
  have a device (docs/71 D254), so kids work without new concepts. The
  summary breaks down by patient as well as by plan.

- **INS-D11. Free.** Everything here works on-device; it only syncs
  like any other table for signed-in users. No new gate point (locked
  decision 5 unchanged).

## Design (2026-12-14)

All schema lands in **one migration** in phase 1, so later phases are
app-only releases.

- **INS-D12. `coverage_sources` table** (docs/88 BEN-D9's name; the UI
  says "plans"). `id`, `user_id`, `name`, `kind` (`insurance` now,
  `benefit` for docs/88 later), `holder_profile_id` (nullable: whose plan
  it is), `archived`, `deleted_at`, timestamps. Shared with the household
  like accounts; never private. Archived, not deleted, while anything
  references it.

- **INS-D13. `transaction_coverages` table**, a child of the expense.
  `id`, `user_id`, `transaction_id` (FK), `source_id` (FK), `kind`
  (`counter` | `claim`), `amount_cents >= 0`, `status` for claims
  (`claimed` | `received` | `denied`; null for counter),
  `claimed_on` (date), `reimbursement_transaction_id` (FK, unique,
  nullable), `note`, `private_to_profile_id` (server-kept copy of the
  expense's, like `transaction_splits`, docs/77), `deleted_at`,
  timestamps. No currency column: always the expense's (INS-D5). A claim's
  amount is what's expected until it's received, then what arrived.
  FK-safe: the expense row is always queued for upload before its
  coverages (PowerSync uploads in order).

- **INS-D14. A received claim is its own record.** Marking a claim
  received creates a `transactions` row: **positive** amount, the account
  the money arrived in, the date it arrived, the **expense's category**,
  note "Reimbursement · <plan>", the expense's Only me flag. The coverage
  row links to it. It shows in lists, the account page and balances like
  any deposit (and the statement audit can match it, docs/81). Undoing
  "received" soft-deletes that record. Editing its amount updates the
  claim's amount.

- **INS-D15. Money back reduces its category, never counts as income.**
  A positive record in an **expense** category is money back: budgets,
  category totals, Insights and the trend subtract it from that category;
  income totals only count income categories. This also gives store
  returns a proper home (INS-D9) with no extra machinery.
  **Which month it reduces: see INS-D16.**

- **INS-D16. Month of a linked reimbursement — decided 2026-12-14: (a), the
  expense's month.**
  (a) *The expense's month (recommended)*: a December physio visit
  reimbursed in January shows Health December = 20 once the money
  arrives; January is untouched. Matches "the budget shows the real
  cost". December's numbers change after the fact.
  (b) *The month the money arrived*: December shows 100, January −80.
  Simpler, matches the bank statement, but Health can go negative in a
  month. An unlinked return always counts in its own month either way.

- **INS-D17. Health categories.** *Superseded the same day by INS-D23,
  before release.* `categories.is_health` (synced),
  true for `cat-health` and its four children on day one (migration on
  the server; a one-time local update for devices that never sync). A
  switch on the category's edit panel. The Insurance section shows on
  records in a health category, or that already have coverage.

- **INS-D18. Patient.** `transactions.patient_profile_id`, nullable,
  defaulting to the payer when coverage is first added. Shown only in
  the Insurance section.

- **INS-D19. Premiums.** `transactions.premium_source_id` and
  `scheduled_payments.premium_source_id`: a premium is a normal expense
  tagged with its plan, and a scheduled premium posts already tagged.
  A plan with no tagged premiums is "premium not tracked" (INS-D6).

- **INS-D20. Upload rules.** Coverage rows follow their expense's owner
  and privacy (`privateGuard`, as for splits); a coverage pointing at a
  plan or reimbursement in another account is refused; amounts `>= 0`;
  status only on claims. Account deletion and P2P sync include both
  tables; P2P leaves private coverage rows out of someone-else syncs.

- **INS-D21. Phases.**
  1. Schema + API + sync (all of the above). Settings → Insurance plans.
     Health switch on categories. The Insurance section on the record
     screen: add counter coverage or a claim per plan, mark a claim
     received (creates the reimbursement record), denied, or undo. Money
     back in budgets, category totals, Insights and the trend (INS-D15/16).
     Patient on the record.
  2. Insurance summary per plan, per patient and total for a year
     (INS-D7), the pending claims list, premiums tagging (INS-D19).
  3. Later: yearly per-service limits, tax export, matching insurer
     deposits in statement import (docs/81).

### Beyond health (2026-12-14, decided before the first release)

The user asked how car, home and other insurance would work. The same
pieces fit (premium = tagged expense; insurer pays the shop = counter
coverage; insurer pays you = claim → received, netting the category), so
plans were generalised before anything shipped. Migration
`2026-12-14-insurance-plan-types.sql` (same release as the first one).

- **INS-D22. Plan type.** `coverage_sources.plan_type`: health, car,
  home, travel, pet, other. The patient (INS-D18) only shows for health
  plans.
- **INS-D23. Plans list the categories they cover.**
  `coverage_sources.category_ids` (jsonb array; JSON text on the device).
  A group's id covers all its subcategories, now and later. Replaces
  `categories.is_health` (dropped; the migration gives plans made before
  it that account's health categories). A new plan starts with its
  type's starter categories (health: Medical/Dental/Pharmacy/Vision; car:
  Car Costs; home: Maintenance & Repairs; travel: Travel; pet: Pets;
  other: none), editable in the plan form. The Insurance card shows on an
  expense in a category some live plan covers, or that already has
  coverage; covering plans are offered first.
- **INS-D25. Full price in lists (2026-12-15, user's request).** A row's
  amount stays what left the account (INS-D2: day totals, budgets and
  balances keep matching the bank). An insured expense gets a small
  line under it: "of $120 · insured" (counter coverage), "$80 back"
  (received), "$80 claim pending" (claimed). `RowAmount.tsx`, used by
  Home, the transaction list and the account page.
- **INS-D24. Deductible.** `transaction_coverages.deductible_cents`,
  optional, information only; shown in the card's numbers line.
- **INS-D26. Children and pets (2026-12-15, user's request).** A new
  shared `dependents` table (name, kind `child` | `pet`, archived; migration
  `2026-12-15-dependents.sql`, its own PowerSync stream, in P2P and
  account deletion). They are patients only: never Paid by, Logged by,
  sign-in, "Only me" or owners, so they aren't household members.
  `transactions.patient_profile_id` holds a profile id or a dependent id
  (no foreign key, like `paid_by_user_id`), so no column change. Patient
  choices: people and children on expenses a health plan covers, pets on
  expenses a pet plan covers; with no household profiles (never signed
  in) "Me" stands for this device's person. On a pet plan's first
  coverage the patient defaults to the only pet, if there's one.
  Managed on Settings → Insurance → Plans ("Children and pets"), not
  Household, so it works without signing in. Archived ones stay on the
  expenses they're already on. Later: turning a grown child into a
  household member, keeping their id.
- **INS-D27. A pending claim opens its panel.** Pending rows link to
  `/transactions/:id?claim=<coverage id>`; the Insurance card opens that
  claim's panel, and closing it drops the parameter.
- Later, only if needed: one claim spanning several expenses (repair +
  rental + towing; today one coverage per expense), and payouts with no
  expense behind them (write-off, theft, settlement; today a normal
  record in a category such as "Insurance payout").

## To design (later)

- Schema: `insurance_plans`; a child table of the transaction for
  coverages (`transaction_id`, `plan_id`, `kind` counter|claim,
  `amount_cents`, claim state, received date/account). Whether a
  received claim is its own `transactions` row (cleaner for balances,
  lists and statement audit, docs/81) or only a child row. Must fit the
  one-write-path rule (locked decision 3), the FK-safe create order of
  docs/50 D185, and the private-records streams (docs/77).
- How Budgets, Insights, the trend chart and the account balance query
  read a received claim (net into the category, plus into the account).
- How a received claim shows in the transaction list and under the
  account filter (it is a real deposit on the bank statement).
- Household: who holds which plan, private vs shared records (docs/77).
- Annual per-service limits (e.g. physio max per year per plan) and
  "remaining coverage". Useful, probably later.
- Tax: a yearly export of out-of-pocket medical costs and premiums
  (the user is in Canada). Later, and the rules need checking first.
- Statement import (docs/81): matching an insurer deposit to a pending
  claim.
