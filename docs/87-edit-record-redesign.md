# 87 — Edit record redesign

Status: design agreed in principle with the user, 2026-12-10 ("your
suggestions look great"). **Proposals ER-D1–ER-D10, not built.** Mockups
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
