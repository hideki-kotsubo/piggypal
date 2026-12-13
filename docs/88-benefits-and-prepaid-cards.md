# 88 — Benefits and prepaid cards

Status: stub, 2026-12-10. **Proposals only (BEN-D numbers), nothing
decided or built.** Grew out of docs/86 (health insurance).

## The ask

How should a user log:

- Brazilian employee benefits paid onto a card every month: meal
  (VR, vale-refeição), food (VA, vale-alimentação), transport (VT,
  vale-transporte). Some cards hold several wallets (food, meal,
  transport, culture), each with its own balance and rules.
- A voucher or subsidy that covers part of a lunch.
- Transit cards loaded with credit (Compass in Vancouver, Bilhete Único
  in São Paulo), where rides are sometimes paid from the card and
  sometimes by tapping a credit card or with cash.

## Benefits vs insurance

A benefit card's balance is the user's money to spend, part of their
pay in kind. Insurance (docs/86) is a discount on a price. So:

- Benefit top-ups are **income** (in their own category), and spending
  from the card is a normal expense. Groceries stay a real cost of
  living: if the user changes jobs, they pay them in cash.
- An insurance or employer coverage is **not income**: it only explains
  why the user paid less (docs/86).

## Proposals

- **BEN-D1. New account kind `prepaid`** for benefit, transit and gift
  cards, next to checking | credit | cash | savings (`accounts.kind`,
  docs/12). Same balance display as other accounts. A multi-wallet card
  is one account per wallet, grouped under the card's institution
  (docs/12 grouping, no new concept).

- **BEN-D2. Starter income category "Benefits"** (slug `cat-benefits`,
  translated like other starters, docs/73 D266), kept apart from Salary
  so Insights can show pay in cash vs pay in kind.

- **BEN-D3. Monthly top-up = income into the prepaid account**, usually
  a scheduled payment (docs/57) with auto-post, since the amount and day
  are fixed.

- **BEN-D4. Spending = a normal expense paid from the prepaid account**
  (Groceries, Dine out, Transport). A lunch paid partly by the meal card
  and partly by a credit card is an account split (docs/50), which
  already works.

- **BEN-D5. A voucher or subsidy with no balance is a coverage**, the
  same as insurance "covered at the counter". Lunch 30, employer covered
  20, user paid 10: the expense is 10 with a coverage of 20. See BEN-D9.

- **BEN-D6. Transit cards, two modes, chosen per card.**
  - *Simple* (no account): a load is a Transport expense from the card
    that paid for it. Rides on the transit card aren't logged.
  - *Precise* (prepaid account): a load is a **transfer** from the
    paying account to the transit card (docs/82). Rides come from
    BEN-D7, never one by one.
  - Either way, a ride paid by tapping a credit card or with cash is a
    normal Transport expense from that account.
  Recommended: simple until transfers exist, then precise. Precise puts
  the cost in the months the user actually rides.

- **BEN-D7. "Update balance" on an account.** The user types what the
  card shows; Flowtab logs the difference as one expense (category set
  per account, e.g. Transport › Rides) dated today. Useful for transit
  cards, benefit cards and cash wallets. A positive difference asks
  whether it was a top-up (income or transfer) instead of logging it.

- **BEN-D8. Insights: "paid by benefits".** Per category and month, the
  part of spending that came from `prepaid` accounts fed by Benefits
  income. Read-only, no new data.

- **BEN-D9. docs/86 generalises to coverage sources.** docs/86's
  "insurance plans" become **coverage sources** with a type: insurance
  plan or employer benefit. Counter coverage, claims and the savings
  summary work the same for both; the summary groups by type, so
  "how much did perks save me" comes for free.

## Dependencies

- BEN-D6 precise mode and the top-up/transfer branch of BEN-D7 need
  transfers (docs/82). Transfers are now the common blocker for the
  former-app re-import (docs/81), transit cards and benefit cards.
- BEN-D5/BEN-D9 need docs/86's coverage model.
- BEN-D1–D4 and the expense side of BEN-D7 can ship alone.

## To design

- Whether "Update balance" stores a marker so later edits to older
  transactions don't silently change the logged difference (probably
  just a normal transaction; the user can edit it).
- Benefit rules (meal card only at restaurants, food card only at
  supermarkets): not enforced, the card itself enforces them.
- VT's salary deduction (up to 6% in Brazil): ignored; net salary
  already reflects it.
- Parser words for these accounts and categories in each language
  (vale-refeição, VR, Compass, Bilhete Único) and starter account
  suggestions per region.
- Expiring balances (some benefit wallets reset): out of scope.

## Built — BEN-D7 "Update balance" (2026-12-12, `feat/update-balance`)

Confirmed by the user 2026-12-12: the difference is logged as an ordinary
record in a "Balance adjustment" category, not as a separate adjustment
table (no migration, no api release).

- **Category:** fixed id `cat-balance-adjustment` (`lib/balanceAdjustment.ts`),
  created on first use inside the same write as the record, stored
  **archived** so it never appears in category pickers, the parser,
  imports, budgets or Categories' Restore list. Its name always shows in
  the UI language (`accounts.adjustmentCategory`; it can't be renamed).
  Not a seed category: a fresh install doesn't get it until it's used.
- **Account page:** "Update balance" under the balance (not on archived
  accounts) opens a sheet: currency chips when the account has several,
  "In Flowtab now", a keypad for the real balance (starts signed like the
  current balance, so an owed card starts negative; the last key flips
  it), the difference to be logged, and "Log adjustment" (disabled until
  something is typed, and when it already matches).
- **Record:** amount = real − current, the account's currency, now, no
  note; payer = the account's owner. It counts in balances and the
  account's month in/out; it's left out of Insights' trend and its
  currency choice. The record can be edited or deleted like any other.

Checked: 399 unit tests (3 new); headless Chromium on a temporary
local-only dev server: sheet, difference, log, balance matches, record
listed on the account and in the transaction list, "Already matches"
on a second try, not on Categories, Insights renders; no page errors.

Differs from the BEN-D7 proposal above: no per-account category and no
"was it a top-up?" question yet. Every difference goes to Balance
adjustment; for a transit or benefit card, open the record and pick its
real category. Per-account categories stay for when `prepaid` (BEN-D1)
is built.
