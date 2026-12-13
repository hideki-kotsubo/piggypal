# 82 — Transfers between own accounts

Status: design, 2026-12-10, branch `feat/transfers`. Stub written
2026-11-07 (T-D1–T-D4); concrete design added 2026-12-10 (T-D5–T-D16).
**Proposals until the user confirms them**; confirmed ones get D numbers
(D337–D339 confirmed 2026-12-10; next free: D340).

Transfers now block three things: the former-app re-import (docs/81,
about 3 years of transfers), transit cards in precise mode and benefit
cards (docs/88).

## Why not two plain transactions

docs/03 said "model as two transactions for now", and CLAUDE.md lists
transfers-as-linked-pairs as deferred (docs/49/50 left it unresolved).
Two plain transactions (−$500 Scotiabank, +$500 Neo) fail in three ways:

- Budgets, Insights and the trend chart count them as spending and
  income.
- Paying a credit card from checking is a transfer. As an expense, the
  money counts twice: the card purchases, then the payment.
- Nothing links the halves; deleting one leaves the other and balances
  drift (the docs/49 failure class).

## The user's cases

- Moving money between banks for perks.
- Paying debts, credit cards included, from a bank account.
- Loading a transit or benefit card (docs/88 BEN-D6).
- Probably cross-currency (Wise CAD → Itaú BRL); the design supports it
  either way.

## Proposals from the stub (2026-11-07)

- **T-D1. One record, two sides.** Shared fields (date, time, note) are
  stored once, following docs/50's rule. Each side has its own account,
  amount and currency.
- **T-D2. No category; kept out of budgets, spending, Insights and the
  trend chart.** Counts in account balances (docs/12).
- **T-D3. Cross-currency without conversion.** Each side keeps its own
  currency (docs/10's never-convert rule); the gap is shown as is, never
  turned into a rate.
- **T-D4. Statement audit matches each side separately** against its
  own account's statement (docs/81). Later phase.

## Design (2026-12-10)

### Storage

- **T-D5. Own table `transfers`, not a kind of transaction.**
  ```
  transfers (
    id uuid pk, user_id uuid not null,
    from_account_id uuid not null references accounts(id),
    from_amount_cents bigint not null check (from_amount_cents > 0),
    from_currency char(3) not null,
    to_account_id uuid not null references accounts(id),
    to_amount_cents bigint not null check (to_amount_cents > 0),
    to_currency char(3) not null,
    occurred_at timestamp not null, note text,
    source text not null default 'manual',      -- manual | import
    import_source_id text,                      -- re-import safety, docs/81
    created_by_user_id uuid not null,
    private_to_profile_id uuid,                 -- docs/77, see T-D13
    deleted_at timestamptz,
    created_at, updated_at,
    check (from_account_id <> to_account_id)
  )
  ```
  Why a table and not `transactions.kind = 'transfer'` + two
  `transaction_splits` legs: every existing reader of `transactions`
  (Inbox = no category, day subtotals, trend, budgets, category totals,
  duplicates, CSV export, import matching) would need a new filter, and
  any one forgotten counts transfers as spending — the exact bug this
  doc exists to prevent. A separate table means existing spending code
  is correct by construction; only the places that *should* see
  transfers (balances, account page, transaction list) add them.
  Exactly two sides, so no legs table. Amounts stored positive; the
  side says the direction.

- **T-D6. Same currency = one amount.** When both sides use the same
  currency the screen shows one amount and saves it to both sides; the
  server rejects unequal amounts in the same currency. Different
  currencies show two amounts.

- **T-D7. Fees are not part of a transfer.** A wire or Wise fee is its
  own expense (Bank fees). Keeps T-D6 simple and fees visible in
  spending. In cross-currency the gap between the two amounts is the
  exchange cost and is only shown, never stored as a fee.

- **T-D8. Sync and upload like any other synced table.** One write path
  (locked decision 3): local insert → upload queue → `/api/sync/upload`,
  added to the table allowlist with an ownership check on both
  accounts. Two streams (shared + private) like transactions. Soft
  delete (locked decision 6). Migration `2026-12-xx-transfers.sql`, also
  in `schema.sql`'s list (docs/58 D220).

### Money maths

- **T-D9. Balances.** `computeBalances` adds `−from_amount` to the from
  account in `from_currency` and `+to_amount` to the to account in
  `to_currency`. `accountMonthFlow` (account page in/out) counts them
  too, shown as their own "Transfers" line so in/out doesn't look like
  income and spending.
- **T-D10. Nowhere else.** Budgets, Insights, trend, category totals,
  Inbox, duplicates: unchanged, they never read the table.

### Screens

- **T-D11. Starting a transfer.** On the transaction screen the
  direction control gets a third option: Expense | Income | Transfer
  (today's "−" key area; becomes docs/87 ER-D3's switch when that's
  built). Picking Transfer on a transaction turns it into a transfer:
  a new transfer with that amount, date, note and its account as From,
  the transaction soft-deleted, the screen replaced by
  `/transfers/:id`. Works for a blank "+" record and for an existing
  expense that was really a card payment (common after import).
  Going back the other way (transfer → expense) the same.
- **T-D12. Transfer screen** `/transfers/:id`, built in docs/87's style
  (first screen in that style, a pilot): amount (+ second amount when
  currencies differ), From and To account rows with currency, When,
  Note, Only me, Delete at the bottom. Autosave, Done, zero-amount
  cleanup on leave (docs/23) like transactions.
- **T-D13. Only me works like on transactions** (docs/77): only the
  creator, only with a PIN; the upload guard extended to `transfers`.
  The account-balance note (`onlyMeAccountNote`) applies.
- **T-D14. Lists.** A transfer is a row in Home's recent list, the
  transaction list and the account page: "Scotiabank → Neo", neutral
  amount colour, a ⇄ mark. Under an account filter it shows that side's
  signed amount (−500 on Scotiabank, +500 on Neo). **Not counted in day
  subtotals** (docs/35), since it isn't spending. Search matches note
  and both account names. Category filter hides transfers.

### Import and later phases

- **T-D15. Former-app import.** `type: 3` lines (two payments, one
  negative, one positive) become transfers with `source = 'import'` and
  `import_source_id`, so re-importing the same file only adds what's
  missing (docs/81). Replaces today's "Transfers come in a later
  import" note.
- **T-D16. Phases.**
  1. Table, sync, store, balances, transfer screen, convert from/to
     transaction, lists. (This branch.)
  2. Former-app import of transfers; the user's re-import.
  3. Typed/voice: "moved 500 from Scotia to Neo", "transferi 500 do
     Itaú pro Nubank", in every parser language.
  4. Scheduled transfers (docs/57, e.g. monthly card payment), statement
     audit (T-D4), docs/88's "Update balance".

## Confirmed by the user (2026-12-10)

- **D337 = T-D5.** Own `transfers` table, not a kind of transaction.
- **D338 = T-D7.** Fees are separate expenses, never part of a transfer.
- **D339 = T-D11.** Transfer is a third option next to Expense / Income
  on the transaction screen, which also converts an existing record.

The other T-D items are the working design for phase 1; flag any change
while building.

## Open questions

- Household: a transfer between two people's accounts (paying back a
  spouse) is allowed as a normal transfer. Any settle-up meaning stays
  out of scope (docs/24 is track-and-report only).

## Built — phase 1 (2026-12-10, `feat/transfers`, not released)

- Migration `2026-12-10-transfers.sql` + `schema.sql`: the T-D5 table.
  Amounts `>= 0` (0 only for a blank record from "+", removed on leave
  like docs/23), not `> 0` as first drafted: a `> 0` check would have
  made the server refuse a blank transfer's first upload and every edit
  after it. Checks: from ≠ to; same currency ⇒ equal amounts (T-D6).
- `deploy/powersync/sync-config.yaml`: `transfers` + `private_transfers`
  streams. **PowerSync must be restarted after the api release**, or a
  signed-in device's transfers upload but never come back down, and the
  next sync clears them locally (the docs/50 splits bug class).
- `/api/sync/upload`: `transfers` allowlist; validators (whole cents
  `>= 0`, `[A-Z]{3}`); `privateGuard` covers transfers (docs/77 rules);
  check-constraint violations (23514) are skipped per op like FK ones,
  not a 500; DELETEs run child rows first (transfers, splits, then
  transactions, then the rest), so an account merge's account DELETE
  never hits a transfer that's deleted later in the same batch.
  `delete-account` removes transfers.
- App: `Transfer` type, local table, store (`addTransfer`,
  `updateTransfer`, `deleteTransfer`, `transactionToTransfer`,
  `transferToTransaction`), balances (`computeBalances`), account merge
  (a transfer between the two merged accounts is deleted, others
  repointed), identity rewrite, P2P datasets (private ones only to own
  devices), "untouched starter account" checks count transfer sides.
- Screens: `RecordKindSwitch` (Expense | Income | Transfer) on the
  transaction screen and the transfer screen; at $0 the switch keeps the
  picked direction (fixes Income on a blank "+", which the "−" key
  couldn't do either). `TransferScreen` at `/transactions/transfers/:id`
  (inside the transactions list's detail pane on wide screens): keypad
  on demand with an OK key (docs/87 ER-D2), From/To with currency, Swap,
  "Received" amount when currencies differ (starts empty, its keypad
  open), Only me, date/time, note, Done, Delete at the bottom.
  `TransferRow` in Home's recent list, `/transactions` and the account
  page; `lib/transferList.ts` merges and filters; day subtotals and the
  totals row leave transfers out except inside one account's list,
  where that account's side counts. Account page: "Transfers in/out"
  tiles apart from In/Out.
- i18n: `recordKind.*`, `transfer.*` in all eight full languages.
- Checked: unit tests (balances, transferList, activity); the final
  table's constraints in a rolled-back transaction on the dev Postgres
  (7/7, nothing saved; PGlite can't start on this machine, out of
  memory); headless Chromium on the dev app in a fresh local-only
  context, 12/12 plus a cross-currency run. Not checked: the upload
  handler end to end, PowerSync, a phone.

### Dev database note

The running dev api applied the *first draft* of the migration (amounts
`> 0`, no equal-amounts check) before it was corrected; migrations don't
re-run. Fixed by hand on dev 2026-12-10 (table empty): the amount checks
are now `>= 0` and `transfers_check1` adds the equal-amounts rule, same
names a fresh install gets. Staging and production get the final file.

### Found on first signed-in use (2026-12-10)

Turning a synced record into a transfer made the transfer vanish
("deleted or doesn't exist"). PowerSync edition 3 sends `timestamp`
columns as `2026-12-10T14:41:35.000000`; the conversion copied that into
the new row and the upload endpoint, which only accepts
`YYYY-MM-DDTHH:MM:SS`, skipped it as `invalid-occurred_at`. The next
checkpoint then dropped it locally. Fixed in the app:
`normalizeOccurredAt()` (format.ts) on every transaction and transfer row
read, so anything copied from a synced row is valid. The headless check
never signed in, so dates never round-tripped there.

### Not in phase 1

- CSV export (docs/08) doesn't include transfers yet.
- Import (phase 2, built below), typed/voice (phase 3), scheduled
  transfers and the statement audit (phase 4).

## Built — phase 2 (2026-12-10, `feat/transfer-import`, not released)

Former-app import of transfers (T-D15), in `importPlan.ts`:

- `type: 3` lines are ordinary import lines now (the "skipped for now"
  status and note are gone). `transferSides()` reads the negative payment
  as From and the positive one as To; any other shape stays a problem.
- **Re-import:** a transfer whose file id is already a `transfers` id
  (even deleted since) is "Imported before". Transfers are looked up only
  among transfers, transactions only among transactions.
- **Matching:** a hand-logged transfer between the same two accounts,
  same currency and amount, within `MATCH_DAYS` (3) is "Looks already
  logged", closest date first, each used once. A hand-logged *expense*
  for the same card payment is not matched (left for the audit, T-D4).
- **Same account:** both wallets mapped to one Flowtab account → "Can't
  import" with the `sameAccount` flag; the builder never writes it.
- **Rows:** one `transfers` row, `id` = `import_source_id` = the file id,
  `source = 'import'`, note = the file's `what` (else `where`), both
  sides in the record's currency. New accounts it needs are created like
  for expenses. `store.importBatch` writes them, skipping ids it has.
- Review rows show transfers as "⇄ Note", "From → To", neutral amount.
- Strings: `import.summaryTransfer`/`import.transferNote` removed,
  `import.flagSameAccount` added, all 8 languages.

Checked: 378 unit tests (7 new); headless Chromium, local-only, a
two-line file (expense + transfer) imported, shown as
"Chequing → Visa" in the list, and a second import of the same file
finds both as "Imported before". Not yet run with the real file.

## Built — phase 3 (2026-12-10, `feat/transfer-entry`, not released)

Typed and spoken transfers, through the same on-device parser and
preview as every other entry (docs/16, docs/22):

- **Words** (`parserVocab.ts`, every pack): strong `transferTriggers`
  always mean a transfer ("transfer", "transferi", "virement", 振替,
  이체, 转账); `transferWeakTriggers` ("moved", "passei", "pasé", 移した,
  옮겼, 转到) only with two accounts named, or one with a side word, so
  "passei no mercado 45" and "moving truck 200" stay expenses.
- **Sides:** a word right before the account ("from"/"to", "do"/"pro",
  "de"/"a", "de"/"vers", 从/到) or a particle right after it (から/へ,
  에서/로). One side marked → the other account named is the other side;
  none marked → first named is From. Account names glued to a CJK
  particle still count ("Neo로").
- **Accounts:** every mention, longest name first; a name two accounts
  share is resolved only by its institution right next to it ("TD
  Visa"), else left unsaid. The parser never guesses an account.
- **Partial names** (user report, same day: "moved 500 from Scotia to
  Neo" came in as an expense — the real accounts are "Scotiabank - Visa",
  "Neo - Checking"…): next to a side word, a Latin word that starts any
  word of an account's name or institution names it; following words
  narrow it ("Neo Checking", "Scotia Visa"; "Neo card" → Neo - Credit
  Card). Several left → `fromCandidates`/`toCandidates`, and the preview
  pre-picks the most-used one marked "guessed". Without a side word a
  partial word means nothing, so "card" in "card payment" stays a note.
- **Preview:** Type · ⇄ Transfer, From and To pickers (picking the other
  side's account swaps them), a side that wasn't said is defaulted and
  marked "default" (the default account, else the most-used other one).
  With one account only, it stays an ordinary entry.
- **Save:** one transfer, same currency both sides, the leftover words
  as its note; "Transfer added" with Undo.

Checked: 392 unit tests (10 new parser cases across en, pt, es, fr, ja,
ko, zh); headless Chromium, local-only: "moved 500 from Cash to Checking
card payment" → preview, Save, row "Cash → Checking" on Home; "transfer
40 to Checking" marks From as default; "12 coffee" unchanged. Not yet
tried with real speech.

Not in phase 3: two amounts in one sentence ("500 CAD that arrived as
1850 BRL") — the transfer screen handles cross-currency after saving.


## Built — phase 4, scheduled transfers (2026-12-12, `feat/transfer-export-scheduled`, not released)

A docs/57 rule with a To account is a scheduled transfer. Same rule
table, same projection, same posting; only what a post writes differs.

- **Migration `2026-12-12-scheduled-transfers.sql`:**
  `scheduled_payments.to_account_id` (null = ordinary rule), checked: a
  live transfer rule has a From account and a different To account, and
  a non-negative amount (`scheduled_payments_transfer_accounts`,
  `_transfer_amount`). `transfers.schedule_id` + `occurrence_date`, like
  the same columns on `transactions`. A transfer rule has one currency:
  both sides use it.
- **Server:** the new columns are uploadable; a PUT of a transfer with a
  `schedule_id` is insert-only, exactly like a posted transaction (D215:
  first post wins, a late duplicate is skipped, never an overwrite).
- **Posting:** Paid / auto-post write a transfer with the deterministic
  uuidv5(rule + date) id, unsigned amount on both sides, source
  `schedule`; Skip writes it soft-deleted. `postedKeys` reads both
  tables, so a posted transfer closes its occurrence on every screen.
- **Budgets:** `committedForMonth` skips transfer rules (T-D: transfers
  never count in budgets).
- **Deletes and merges:** deleting the rule soft-deletes its transfers;
  an account merge repoints `to_account_id` too and soft-deletes a live
  rule whose two sides would become the same account; the "is this
  account still used" checks (sign-in, pairing) include
  `to_account_id` (`scheduleTargetRefs`).
- **Schedule screen:** Expense / Income / Transfer switch
  (`RecordKindSwitch`), only while the rule has nothing logged (switching
  later would orphan its history). Transfer shows From / Swap / To
  (picking the other side's account swaps them) and hides installments,
  category, location and payer. Logged section lists its transfers;
  Skipped ones can be marked paid.
- **Lists:** Schedules shows "From → To" with a neutral amount; an
  account page's Coming up includes rules where the account is either
  side, signed for that account; "Paid" on a varying-amount transfer
  opens the transfer's own screen.

Checked: migration 8/8 on temp copies in a rolled-back transaction;
api + app typecheck; 396 unit tests (3 new); headless Chromium on a
temporary local-only dev server, 9/9: new rule as Transfer, Save,
Paid → one transfer "Cash → Checking" in the list, Schedules row shows
"Cash → Checking". Not tried: a signed-in device (dev api must restart
to apply the migration), PowerSync, a phone.

Release: api minor (migration + upload columns), then PowerSync restart
(new columns in the sync rules' `SELECT *` tables), then app.
