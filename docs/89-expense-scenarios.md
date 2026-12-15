# 89 — More expense scenarios (brainstorm)

Status: brainstorm, 2026-12-14. Nothing decided. Items 1 and 2 are in
docs/00-backlog's Next; item 3 (tax-deductible expenses) was discussed
and parked for later (2026-12-15, backlog Later). Everything here is an expansion of the v1 scope (CLAUDE.md's
"MVP scope — resist expansion"), so each item needs its own yes.

## Where this came from

While generalising insurance plans to car, home and other insurance
(docs/86 INS-D22–D24), the user asked which other expense situations
Flowtab doesn't handle yet. This is the list, roughly ordered by value
for the effort, with what each one would build on.

## Reusing the insurance work (docs/86)

The insurance work added two general pieces:

- **Money back nets a category** (`lib/spending.ts`): a positive record
  in an expense category lowers that category's spending, dated like the
  expense it's linked to (INS-D15/D16a).
- **A claim lifecycle** linked to one expense: claimed → received (its
  own deposit record, INS-D14) or denied.

### 1. Refunds and returns for any purchase — backlog: Next

A store return, cancelled order, chargeback or price adjustment is
logged today as a positive record. It already lowers the category (it's
in an expense category), but it counts in the month it arrived, and the
transaction list's Type filter shows it as Income.

Idea: a "Refund of…" link on a positive record, pointing at the original
purchase. The link dates the refund to the purchase's month (same rule as
INS-D16a), the Type filter treats linked refunds as part of Expense, and
the purchase shows "Refunded $X" (fully or partly). It's docs/86's claim
without a plan, so it may be a third `transaction_coverages` kind
(`refund`) or a plain `refund_of_transaction_id` column. To decide when
it's built.

Also fixes docs/86's known gap: reimbursements counted as Income by the
Type filter.

Size: small.

### 2. Work expenses your employer reimburses — backlog: Next

You pay for a work lunch, a conference or a taxi, send an expense claim,
and the employer pays you back with your salary or separately. The flow
is exactly docs/86's claim: paid → claimed → reimbursed (or denied), with
the money back netting the category instead of counting as income.

Idea: the employer as a plan of kind `benefit` (already a value of
`coverage_sources.kind`, reserved by docs/88 BEN-D9), type "Employer",
covering the categories you choose. Adds a "Pending reimbursements" view
(shared with docs/86 phase 2's pending claims list), and optionally
"Mark these 5 as claimed" in one go, since expense reports are batches.

Open: whether a work expense should leave your own budgets entirely
(you never really spent it) or count until the money arrives. The second
matches how insurance works.

Size: small.

### 3. Tax-deductible expenses and a yearly summary — parked (backlog: Later)

Many expenses lower your taxes: medical expenses, charitable donations,
childcare, education. The insurance data already knows the out-of-pocket
health cost per patient per year, which is most of what a medical claim
needs.

Examples from the user's two countries (to confirm against the tax
authorities' current rules before building anything — Flowtab reports
totals, it doesn't give tax advice or compute a credit):

- **Canada:** the medical expense tax credit counts eligible
  out-of-pocket costs (after insurance reimbursements) for you, your
  spouse and dependent children, over any 12-month period ending in the
  tax year, above a threshold tied to net income. Private health plan
  premiums you pay yourself count too. Also donations, childcare,
  moving expenses.
- **Brazil (IRPF):** health expenses are deductible without a cap, for
  the taxpayer and dependents, minus what plans reimbursed, and each one
  needs the provider's name and CPF/CNPJ. Education is deductible up to a
  yearly limit per person.

Sketch from the discussion (2026-12-14), parked by the user on
2026-12-15 before answering its questions:

- A record is deductible by its category's default (Medical, Childcare,
  Donations…) with a per-record override (not every pharmacy item
  qualifies).
- Amount = out of pocket: counter coverage is already excluded, received
  claims are subtracted, self-paid health premiums count (Canada; needs
  docs/86 phase 2's premium tagging).
- Per person (the patient for medical), per currency (no FX).
- Canada: find the best 12-month window ending in the tax year.
- Brazil: provider name + CPF/CNPJ, likely on a saved provider.
- Phases: A Canada medical + CSV; B donations, childcare; C Brazil IRPF.

Open questions: which countries (does the user still file IRPF?), which
kinds first, output (screen + CSV? an accountant's or tax software's
format?), free or paid, and a "no receipt yet" flag once receipt photos
(docs/77) exist. Suggested answers: Canada + medical first, screen + CSV,
free, receipt flag later.

Size: medium.

## New, often requested in budgeting apps

### 4. Tags for trips and projects

"Japan 2026", "Basement renovation": a label that crosses categories and
currencies, with a total per tag (per currency, never converted —
docs/10). Filter by tag in the transaction list; optionally a budget per
tag. Probably the most requested of these. Size: medium.

### 5. Credit card billing cycles

Closing day and due date per card; "this bill so far", what falls on the
next bill, and a reminder before the due date. Brazilian users think in
*faturas*, and installments (docs/57) already land on future bills. Size:
medium.

### 6. Saving monthly for yearly bills

Annual car insurance, property tax, a yearly subscription: set aside a
monthly amount and see whether you're on track when the bill comes.
Builds on schedules (docs/57) and budgets. Size: medium.

### 7. Rollover of unused budget

Optional per category: what you didn't spend this month adds to next
month's budget (and overspending takes from it). Size: small to medium.

### 8. IOUs with people outside the household

"I paid dinner, Ana owes me $40", partial payments, settle up. Kept
outside the household on purpose (see below). Size: medium to large.

### 9. Subscription check-up

Spot repeating charges in the history, flag price increases, and remind
before a free trial ends. Pairs with docs/81's audit. Size: medium.

### 10. Return and warranty deadlines

"Return by Jan 10", "Warranty until 2028" on a purchase, with a reminder.
Fits with receipt photos (docs/77 part B). Size: small.

### 11. Card holds

Hotel deposits, gas pumps, car rentals: money held now and released
later, shown as pending until it clears or turns into the real charge.
Size: medium.

### 12. Money lent to family or friends

A loan out, paid back in parts, with what's still owed. Close to 8 but
over months, not one dinner. Size: medium.

## Against locked decisions — flag before building

- **Combined totals across currencies** (a trip's total in CAD, a tax
  summary in one currency) needs exchange rates, which CLAUDE.md defers
  ("multi-currency conversion/FX rollup"). Items 3 and 4 must stay
  per-currency unless that decision is reopened.
- **Settling up inside the household** goes against docs/24's "track and
  report only, no settlement math". Item 8 stays outside the household
  so it doesn't reopen it, but it's close.
