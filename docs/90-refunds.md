# 90 — Refunds and returns linked to the purchase

Status: built 2026-12-15 on `feat/refunds`, not released. From docs/89
item 1 (the user: "start the refunds and returns feature"). Expands the
v1 scope a little; reuses docs/86's money-back rules.

## The problem

A store return, cancelled order, chargeback or price adjustment comes
back as money in. Logged as a positive record it either counted as
Income (in an income category, or the Type filter, which went by sign)
or, in an expense category, lowered spending in the month it arrived,
not the month of the purchase. There was no way to see that a purchase
had been refunded.

## Decisions

- **R-D1. A refund is an ordinary positive record with a link.**
  `transactions.refund_of_transaction_id` (nullable, FK to
  `transactions`). Several refunds can point at one purchase (partial
  refunds). No new table: it's a record in the account it went into,
  with the account's balance, like docs/86 INS-D14. Migration
  `2026-12-15-refunds.sql`. The upload handler only accepts a link to
  this account's own record, never to itself (skipped as
  `missing-reference`).
- **R-D2. It counts against the purchase: same category, purchase's
  month.** Same rule the user chose for insurance (docs/86 INS-D16a):
  `lib/spending.ts` dates a linked refund like its purchase. If the
  purchase is deleted, the refund counts on its own date.
- **R-D3. Money back is Expense in the Type filter.** Any positive record
  in an expense category (a refund, linked or not; an insurance
  reimbursement) shows under Expense, not Income. Fixes docs/86's known
  gap. `recordTypeOf(t, kindOf)`.
- **R-D4. Log a refund from the purchase.** An expense gets "Log a
  refund" (a link under the cards); then a Refunds card lists each refund
  with "Refunded $X of $Y" / "Fully refunded" and "+ Log another
  refund". The form asks for the amount (starts at what's not refunded
  yet), the account it went back to (the purchase's) and the date; the
  record takes the purchase's category, currency, merchant, payer and
  "Only me" flag, with the note "Refund · <purchase>".
- **R-D5. Link an existing positive record.** A positive record shows a
  Refund card: "Refund of › Not linked". The picker lists expenses in
  the same currency, closest in time first (earlier ones before later),
  narrowed by a search, and linking also moves the record into the
  purchase's category. "Unlink from the purchase" removes the link but
  keeps the category, so it still counts as money back there. For
  refunds already logged as income, e.g. by the former-app import.
- **R-D6. Shown in lists and titles.** A purchase's list row gets the
  small line "$40 refunded" (or "refunded" when fully refunded), next to
  docs/86 INS-D25's insurance line. A refund's screen is titled
  "Refund" (so is a received insurance reimbursement).
- **R-D7. Not converted to a transfer.** A refund, or a purchase with
  refunds, can't become a transfer (docs/82), like insurance records.
- **R-D8. A linked refund takes its details from the purchase**
  (2026-12-15, the user's call after trying it). On a refund linked to a
  purchase, and on a received insurance reimbursement, the
  Expense/Income/Transfer switch, Location, Split and the People card are
  hidden; Category and Currency show read-only. Category, currency,
  location, payer and "Only me" are copied from the purchase when linked
  or logged, and follow it when the purchase changes. Amount (partial
  refunds, restocking fees), Account (replaced card, cash, store credit),
  When (the day the money came back) and Note stay editable. Unlinking
  gives the record back every field.

## Not done

- Insurance reimbursements stay linked through their claim (docs/86),
  not through this column, and don't show the Refund card.
- The former-app import doesn't link refunds automatically; link them by
  hand with R-D5.
- A refund larger than the purchase is allowed and just shows "Fully
  refunded".

## Checked (2026-12-15)

Migration on dev data and `schema.sql` from scratch, both rolled back;
the real upload handler 6/6 (link, later PATCH link, self-link and
unknown purchase refused), rolled back; 417 unit tests; browser 21/21 on
a temporary dev server (phone + desktop, not signed in): log a refund,
second refund starts at what's left, list line, Type filter, link back,
link an existing record by search, unlink, category totals.

R-D8 (same day): browser 31/31 including the locked fields and a refund
following its purchase's category change; insurance 29/29, list line
5/5 and record screen 16/16 still pass; 417 unit tests.
