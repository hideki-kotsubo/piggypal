# 87 — Edit record redesign

Status: design agreed in principle with the user, 2026-12-10 ("your
suggestions look great"). **Built 2026-12-12 on `feat/edit-record`**,
see "Built" at the end. Mockups
on the private design canvas "Flowtab — health insurance flow", bottom
row (A existing record, B new record from +, C health record with
Insurance).

## Why

The transaction screen (docs/17, `TransactionEditForm.tsx`) shows the
keypad all the time. On a phone it takes about half the screen, so
everything else (category, people, date, note, location) sits below the
fold, and there's no room for new sections such as Insurance (docs/86).
Delete sits top right, close to Back.

## Today's fields (nothing may be lost)

| Today | New place |
|---|---|
| Account pill | Payment card → Account row |
| Currency pill | Payment card → Currency row |
| Amount + keypad | Amount at the top; keypad opens on demand (ER-D2) |
| "−" key (expense/income) | Expense / Income switch (ER-D3) |
| Split across accounts (legs, add/remove leg, remaining banner) | Payment card; legs replace the Account row while split (ER-D5) |
| Category pill | Details card → Category row |
| Date + Time inputs | Details card → one "When" row |
| Note | Details card → Note row, typed in place |
| Location + suggestion chips | Details card → Location row, chips under it |
| Paid by chips | People card → Paid by row |
| Logged by caption | People card → Logged by row (read-only) |
| Only me + hints (sign in / set PIN / verify / on / account note) | People card → Only me switch, same hints under it |
| Delete transaction (+ confirm) | Bottom of the screen |
| Done | Top bar, right |

## Proposals

- **ER-D1. Grouped cards with labels.** Payment, Details, People, and
  (health categories only) Insurance between Details and People. Rows
  are 46px+ tall, label left, value right, same sunken-zone and radius
  tokens as docs/21. Account, currency, category and When open the same
  pickers as today, as bottom sheets (docs/79 D311).

- **ER-D2. Keypad on demand.** A new record from "+" (docs/19), or any
  record whose amount is 0, opens with the keypad docked at the bottom.
  An existing record opens with it closed; tapping the amount opens it.
  The keypad's last key is **Next**, which closes it. Backspace stays.

- **ER-D3. Expense / Income switch under the amount** replaces the "−"
  key. Same signed-cents storage, same default (expense) as today
  (`direction` from the amount's sign). Switching flips the sign. The
  title follows it ("Expense" / "Income", "New expense" from "+").

- **ER-D4. Delete at the bottom**, as a text button in the warn colour,
  keeping today's confirm step.

- **ER-D5. Split stays in the Payment card.** "Split across accounts"
  is a row; once on, the Account row becomes the list of legs (account +
  amount each), with "Add account", remove per leg, the live
  "remaining to allocate" line and "Cancel split". Same rules as docs/50
  D184–D186 (split only on an already-saved record, never blocks
  autosave).

- **ER-D6. People card only when it has something to show.** Paid by
  chips only with a household (docs/38's rule, unchanged). Logged by
  as a read-only row. Only me as a switch with today's states and hints
  word for word (`transaction.onlyMe*` keys).

- **ER-D7. When = one row.** "Dec 8, 2026 · 5:33 PM" opens a sheet with
  date and time together. Same stored fields.

- **ER-D8. Note and Location are typed in place**, right-aligned in their
  rows. Location suggestions (docs/15, recency-ranked) show as chips
  under the Location row while it has focus or is empty.

- **ER-D9. Behaviour unchanged.** Autosave on every change, Done, the
  zero-amount cleanup when leaving (docs/23), typed/voice entry and its
  preview (docs/22), the desktop list + detail pane (docs/80 D313).

- **ER-D10. Desktop and tablet.** In the wide layout the amount is a
  plain text field you type into with the keyboard, and the keypad only
  shows on touch. Same cards, same order (docs/80's same-functionality
  rule).

## To design / check while building

- Keypad dock vs the iOS safe area and the bottom entry dock (docs/31,
  docs/65); the form must scroll above the keypad, never under it.
- Next: just close the keypad, or close it and open the Category sheet
  when the category is empty (faster for "+")? Try both on a phone.
- Split legs' own amount entry: keypad per leg or plain inputs.
- Insurance section slot and its rules: docs/86.
- New i18n keys (section titles, When, Expense/Income, Next) in all
  languages; key-parity test (docs/73 D264).
- Headless screenshots in every locale: longer French and Portuguese
  labels must still fit left of their values.

## Built (2026-12-12, `feat/edit-record`)

`TransactionEditForm.tsx` rewritten to ER-D1–ER-D10; every field from the
table above kept, all writes unchanged (autosave, split rules, Only me,
the fresh-blank cleanup in `TransactionScreen`).

- **Top:** the amount, then Expense / Income / Transfer. Phones: tap the
  amount for the keypad, docked at the bottom (`.record-keypad-dock`, the
  form gets bottom padding so it scrolls above it, safe-area aware);
  its last key is **OK** (was Next; renamed 2026-12-13 at the user's request, same label as the transfer keypad) and only closes it (the "open Category when
  empty" variant is not tried yet). It opens by itself while the amount
  is 0. Wide windows (`useWidthClass() !== 'compact'`, so tablets too):
  a plain field, `textToCents` / `amountToText` in `lib/cents.ts`
  ("12.5", "12,50", "1 234.56"; yen stays whole).
- **Title** follows the record: Expense / Income, "New record" while the
  amount is 0 (not "New expense": at 0 the kind can still be Income).
  **Done** moved to the top bar, right.
- **Payment card:** Account and Currency rows open sheets
  (`AccountCurrencyPicker` got `listOnly`). Split parts are rows too
  (2026-12-14): "Visa ›" opens the account panel (picking another part's
  account swaps the two), the amount opens the same docked keypad (typed
  field on wide windows), × removes, then "+ add another account" and
  "Cancel split" rows. A part's sign follows the record's kind, and
  switching Expense/Income on a split record now flips every part (it
  used to flip only the total, leaving it out of step with its parts).
- Opening any panel closes the keypads first.
- **Details card:** Category (sheet with `CategoryPicker`), When (one
  row, sheet with date + time), Note typed in place. **Location** opens
  its own panel too (changed 2026-12-14 at the user's request, replacing
  ER-D8's typed-in-place chips): tall (`BottomSheet tall focusInput`),
  the field focused at the top beside the panel's Done so both stay above
  the phone keyboard, up to 12 most-used places under it (narrowed while
  typing), tap one to pick and close, Enter closes, "Clear location".
- **People card** only with a household or Only me: Paid by chips,
  Logged by (read-only), Only me with today's hints.
- **Delete** at the bottom, same confirm.
- Strings: `record.*` in all 8 languages.

Not changed: the transfer screen (`TransferScreen.tsx`) keeps its own
layout; bringing it into the same cards is a follow-up.

Checked: `tsc -b`; 402 unit tests (3 new for typed amounts); headless
Chromium on a temporary local-only dev server, 16/16 at 390px and
1280px: "+" opens "New record" with the keypad, typing, Next, Category /
When / Account sheets, note, Income title, Delete at the bottom, amount
tap reopens the keypad, Done saves; desktop typed "45.60" saved. French
and Portuguese labels fit at 390px. Not on a phone yet (keypad vs the
iOS home indicator).

2026-12-14 follow-up check: Location panel + split rows, 12/12 (field
focused, typed place saved and suggested next time, pick closes, parts as
rows, docked part keypad, total = sum, part account swap, Income on a
split keeps the total and saves +$8.00); the first check rerun, 16/16.

2026-12-14, first iPhone test (iPhone 17e, Safari): the Location panel
opened as a blank white screen. The panel slid up from below the screen
and its field was focused at the start of the slide, so Safari scrolled
the whole view to the still-hidden field and left the panel out of sight.
Fix: the tall panel fades in instead of sliding, the field is focused with
`preventScroll`, and on phones the panel's layer follows
`window.visualViewport` (top and height), so it always sits in the area
above the keyboard. Checked in Chromium as a phone (10/10, with the
visible area shrunk to stand in for the keyboard); WebKit can't run here,
so the real check is the iPhone again.

2026-12-14, follow-up: the Location panel's places are chips now, like
Category's (more fit above the keyboard: 10 of 10 in the phone check,
long names cut with "…" but saved in full). Also fixed: Enter in the
Location field closed the panel and then reopened it, because the same
key press went on to the Location row once focus returned there; the
earlier check had closed the panel with Done, so it never caught this.

2026-12-14, the Transfer screen in the same layout (`TransferScreen.tsx`,
branch `feat/transfer-screen`): the amount on top, with "Received" under
it when the two currencies differ (its own keypad, or a typed field on
wide windows), then Expense / Income / Transfer. An Accounts card with
From, Swap and To rows; each side opens a panel with its account list and
currency list, and picking the other side's account still swaps the two.
A Details card with When (panel) and Note; People (Only me) when it
applies; Delete at the bottom; Done in the app bar; the keypad docked,
closed by OK. Behaviour unchanged. New strings `transfer.accounts`,
`transfer.receivedLabel` in all 8 languages. The scheduled-transfer
screen (ScheduleScreen) keeps its own layout. Checked in headless
Chromium, phone and desktop sizes: 18/18, no page errors (first reported as
19/19, a miscount).

2026-12-14, the schedule screen (`ScheduleScreen.tsx`, branch
`feat/schedule-screen`) in the same layout, for all three kinds: the
amount on top ("Amount each time" / "Total of the purchase") with the
docked keypad or a typed field, Expense / Income / Transfer under it (a
rule with logged payments can still flip expense ↔ income, never to or
from a transfer, as before). Cards: Payment (Account, Currency panels) or
Accounts for a transfer (From with account + currency, Swap, To with
accounts only, one currency); Details (Name, Category panel, Note on each
payment, Location panel, Paid by); Repeats (Recurring / Installments,
installment rows, frequency, Every, First payment, cadence line, the
timing-change box, Ends); Amount (Same every time / Varies, auto-log).
Done in the app bar once saved; a new rule still saves with the button at
the bottom, where its errors show. The Location panel is now one shared
component (`LocationSheet.tsx`) used by both screens. Fields and rules
unchanged. Checked in headless Chromium, phone and desktop sizes: 23/23,
plus the record screen's Location, chip and transfer checks rerun
(12/12, 5/5, 18/18), no page errors.
