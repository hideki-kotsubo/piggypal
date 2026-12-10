# 86 — Health insurance: coverage, reimbursements, savings

Status: stub, 2026-12-09. **Proposals only (INS-D numbers), nothing
decided or built.**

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

## To design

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
