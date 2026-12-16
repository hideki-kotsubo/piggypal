# What's new in Flowtab

<!--
How to write an entry (docs/59):

- Write the next release's notes under "## Unreleased", at the top.
  Don't guess the version: scripts/deploy-app.sh turns the heading into
  "## 0.3.0 — 2026-10-12" when you release, and refuses to release
  without notes (pass --no-changelog for a silent release).
- Write for people who use the app, not for developers: what they can
  now do, or what works better. Skip refactors and internals.
- An optional short paragraph, then "- " bullets. **Bold** is the only
  formatting. Indent a line to continue the bullet above it.
- The same text is shown in the app (About → What's new), on the
  website's changelog page, and printed at release for the App Store
  and Play Store release notes.
-->

## 0.26.0 — 2026-12-16

- **Work expenses your employer pays back.** Add your employer under
  Settings → Insurance & reimbursements → Setup → **Employers**, pick
  the categories it pays back,
  then add a claim on a work expense. It counts in your budget until the
  money arrives; mark it received and the deposit is logged in the
  expense's category, not as income. Waiting claims show in the Pending
  tab with your insurance claims.

## 0.25.0 — 2026-12-16

- **Refunds and returns.** On a purchase, tap **Log a refund** when money
  comes back: it counts against that purchase's category and month, never
  as income, and the purchase shows how much was refunded. You can also
  link money you already logged to the purchase it came back for.
- **Money back shows under Expense.** In the transaction list's Type
  filter, refunds and insurance reimbursements are now part of Expense,
  not Income.
- **Pending claims.** Settings → Insurance now has a Pending tab listing
  every claim still waiting for the insurer, oldest first, with how many days it has been
  waiting and the total. The Settings row shows how many are pending.
  Tapping one opens the claim, ready to mark received or denied.
- **Children and pets as patients.** Add them under Settings → Insurance
  → Plans. A child can be the patient on health expenses and a pet on
  vet bills a pet plan covers, without becoming a household member.

## 0.24.0 — 2026-12-15

Insurance, first part: health, car, home and more.

- **Your insurance plans.** Add them in Settings → Insurance: what kind
  each one is (health, car, home, travel, pet), whose it is, and which
  categories it covers.
- **Coverage on your expenses.** Expenses in a covered category get an
  Insurance section: note what the plan paid directly (at the clinic, at
  the body shop), or send a claim and mark it received when the money
  arrives. You can note a deductible too.
- **Money back lowers your spending, not your income.** A reimbursement
  is logged in the account it went into and counts against the
  expense's category and month.
- **See the full price in your lists.** An insured expense keeps the
  amount you paid, with a small line under it: "of $120 · insured", or
  "$80 claim pending" until the money arrives.

## 0.23.0 — 2026-12-14

- **Scheduled payments get the new layout.** Rent, installments and
  scheduled transfers: the amount on top, then Payment, Details, Repeats
  and Amount, with account, category and location in their own panels.

## 0.22.0 — 2026-12-14

- **Transfers get the new record layout.** The amount on top, then From
  and To in one card, each opening its own panel to pick the account and
  currency. When and the note sit in Details, Done is at the top.

## 0.21.0 — 2026-12-14

- **A cleaner record screen.** Amount on top, then Payment, Details and
  People in tidy groups. The keypad opens when you tap the amount and
  closes with **OK**, so everything else fits on screen. Account,
  category, date and location open in their own panel, with your usual
  places one tap away. Split purchases list each account as its own row.
  Done is at the top and Delete at the bottom. On a computer, type the
  amount with the keyboard.

## 0.20.0 — 2026-12-13

- **Update an account's balance.** On an account's page, tap **Update
  balance** and type what your bank shows. Flowtab logs the difference
  as a **Balance adjustment**, so the account matches again. Adjustments
  count in balances but not in your spending.

## 0.19.0 — 2026-12-13

- **Schedule a transfer.** A scheduled payment can now be a transfer
  between your accounts, like the monthly card payment from your bank
  account. Pick **Transfer** on a new schedule, then From and To. Each
  payment you mark as paid, or that's logged automatically, becomes a
  transfer, and the account pages show what's coming in and out.

## 0.18.0 — 2026-12-10

- **Type or say a transfer.** "Moved 500 from Scotia to Neo",
  "transferi 500 do Itaú pro Nubank" or "ScotiaからNeoへ5万円振替" now
  becomes a transfer between your accounts, in every language Flowtab
  understands. Check From and To in the preview before saving.

## 0.17.0 — 2026-12-10

- **Filter the transaction list by type.** A new **Type** filter shows
  expenses, income, transfers, or any mix of them, together with the
  other filters, so you can list every transfer between your accounts.

## 0.16.0 — 2026-12-10

- **Transfers between your own accounts.** Moving money from one account
  to another, or paying off a credit card, is now a transfer instead of
  an expense: account balances stay right, and it never counts as
  spending or income in budgets and Insights. On any record, pick
  **Transfer** next to Expense and Income. It works across currencies
  too: type what left and what arrived.

## 0.15.12 — 2026-12-10

- **iPhone on iOS 27: Flowtab explains when voice stops hearing.** A bug
  in iOS 27 stops voice in Safari and home-screen apps after the first
  use. Flowtab now says so, and how to get it back, instead of offering
  a reload that didn't help, with a link to the Flowtab app on the App
  Store, which isn't affected.

## 0.15.11 — 2026-12-09

- **Voice works again on the next try.** After a recognized entry, a
  Cancel or switching the voice language, voice could stay deaf until
  the app was closed and reopened. Each try now starts fresh, and a try
  that never hears anything gives up after 15 seconds on Android too.
- **Finish your sentence.** On iPhone, a short pause no longer cuts you
  off ("two hundred… fifteen twenty-three"). What you've said shows as
  you speak, it finishes after two seconds of quiet, and **Done**
  finishes right away.
- **iPhone app: voice keeps working after the first entry.** The app
  now uses Apple's own speech recognition, so it no longer stops
  hearing you after one try. In the iPhone web app, if voice stops
  hearing, Flowtab offers to reload, which fixes it.

## 0.15.10 — 2026-12-09

- **Insights' 30-day chart follows your currency:** it shows the currency
  you spend in most, instead of always Canadian dollars, so reais, pesos
  and others no longer show a flat zero line.

## 0.15.9 — 2026-12-09

- **New starter categories:** Pets, Furniture & Appliances, Taxes &
  Government, Financial (bank fees, insurance, professional services),
  and income besides Salary: Freelance, Interest & Dividends, Refunds,
  Cashback & Rewards.
- **Add starter categories** in Categories brings in the ones you don't
  have yet, leaving out any you already have under the same name.
- More starter categories: **Garden**, **Office & Stationery** and
  **Software & Cloud**.

## 0.15.8 — 2026-11-25

- **Faster transaction list** with years of history: it loads more as
  you scroll, and opening a transaction or going back is instant again.
- Dates from earlier years now show the year in the list ("28 Nov 2024").
- Fixed: typing in the Transactions search box could drop letters.
- Fixed: very large changes, like merging an account with thousands of
  transactions, could get stuck and never sync.
- Fixed: merging two accounts left purchases split across cards pointing
  at the account that was merged away.

## 0.15.6 — 2026-11-10

- Fixed: on some accounts, the person who created the account couldn't
  delete it, or reset their PIN with an emailed code, because the app
  didn't recognise them as the owner.
- The account owner no longer has a Remove button in Household.

## 0.15.5 — 2026-11-02

- **Date and Time line up on iPhone and iPad.** On a transaction, the
  Time box no longer spills over the Date box or off the screen edge.

## 0.15.4 — 2026-11-02

- **iPad: nothing hidden under the status bar.** The menu and the top
  bar now start below the clock and battery, instead of under them.
- **Slimmer entry bar on phones.** Less empty space under the "type or
  say what you spent" box at the bottom of Home.
- **Undo is back in view.** After saving an entry, the "Added · Undo"
  message now shows just above the entry bar, instead of hidden behind
  it on iPhones.
- On a phone, an empty Home now points you to the entry box **below**,
  where it actually is.
- **Clearer ways to add a device.** In Settings, "Connect a device" is
  now **Sync directly with a device**, with a line saying it works
  device to device, without cloud sync. To add a device to your
  account, use **Household → Add a device**.
- **Household shows even when you're signed out.** It explains that it
  works through cloud sync and offers Sign in. People you sync with
  directly are listed there too.
- "Scan a code from a signed-in device" on the sign-in screen is now a
  proper button.

## 0.15.3 — 2026-11-01

- **Tapping away closes the entry card, and only that.** With the
  understood entry or the listening panel open, a tap anywhere else just
  closes it, instead of also opening the record you tapped behind it.

## 0.15.2 — 2026-11-01

- **Clearer listening.** While the mic is on, a large pulsing mic shows
  that Flowtab is listening, with a ring counting down the seconds it
  keeps listening and a **Cancel** button, so you don't have to wait. Tap
  the language to pause and pick another; listening starts again in it.
- **Voice log in About.** If voice entry stops hearing you, About now
  shows what happened in your last few tries (never what you said), so
  you can copy it into a bug report.

## 0.15.1 — 2026-10-31

- **Flowtab on iPad.** The iPhone app now runs full screen on iPad,
  with the menu on the left and lists and details side by side.
- **Voice works after switching languages.** Picking another voice
  language, such as Spanish or Japanese after English, could leave the
  mic listening without ever hearing anything.

## 0.15.0 — 2026-10-30

Flowtab now has a proper layout for computers and other wide windows.

- **A menu on the left** takes you straight to Home, Transactions, Inbox,
  Insights, Accounts, Categories, Scheduled and Settings.
- **List and details side by side.** Pick a transaction, account,
  scheduled payment, category or setting and it opens next to the list,
  so you can go through them one after another.
- **Add from anywhere.** The "type or say what you spent" box sits at
  the top of every screen.
- **Home shows more at once:** your recent spending next to the
  last 30 days and this month's budgets.
- On phones the app looks and works as before, and the iPhone and
  Android apps now stay upright when you turn the phone.
- **Tidier location suggestions.** A location already filled in shows
  as one selected chip. An empty field suggests your six most used
  places, and typing searches all of them.

## 0.14.1 — 2026-10-28

- **Split purchases show up under each account.** Filtering your
  transactions by account, or tapping "see all" on an account's page, now
  includes purchases split across several accounts, counting only that
  account's share, so the total matches the account's balance.

## 0.14.0 — 2026-10-28

- **A tidier Settings.** Settings is now a short page of groups (your
  money, sync and household, preferences, app), each opening its own page,
  with your sync status at the top.
- **A page for each account.** Tap an account to see its balance, money in
  and out this month, scheduled payments coming up, and its latest
  entries. Edit it from there.
- **Accounts are easier to find.** Accounts are grouped in a card per
  bank, with search once you have a lot of them, totals for each currency,
  and filters per person in a household.
- **Categories at a glance.** Switch between Expense and Income, see what
  each category spent this month, and how far along its budget is.
  Subcategories hang clearly under their group.
- **Editing slides up from the bottom.** Accounts and categories now open
  in a panel instead of inside the list, so it's always clear what you're
  editing.
- **Bring back archived categories and accounts.** Archived ones now have
  a Restore button.

## 0.13.0 — 2026-10-27

- **"Only me" entries.** In a household, tick **Only me** on an entry you
  logged and it syncs only to your own devices. Nobody else in the
  household sees it, and you can switch it back to shared any time.
- **A PIN for each person in the household.** Set it in Settings →
  Household. A new device can only sign in as you, and get your Only me
  entries, once your PIN is entered on it.
- **Forgot your PIN?** Change it on another device that's already you, or
  ask someone in the household to reset it from theirs. Nothing is lost,
  and you'll see who reset it and on which device. The account owner can
  also get a reset code by email.

## 0.12.0 — 2026-10-22

- **Chinese entries are understood**, in Simplified and Traditional:
  "昨天在全家买咖啡35元", "房租3万元", "3块5" or "上周一电影60元" fill in
  the amount, the category, the date and the shop. 元 means yuan in
  Simplified and New Taiwan dollars in Traditional, and "¥" means yuan
  when you write in Chinese.

## 0.11.0 — 2026-10-22

- **Korean entries are understood**: "어제 커피 4500원", "월세 50만 원" or
  "지난주 월요일 영화 12000원" fill in the amount in won, the category, the
  date and the shop.

## 0.10.1 — 2026-10-22

- In browsers without voice input (like Firefox), the mic button now
  shows, dimmed, and tells you which browsers support it.

## 0.10.0 — 2026-10-22

- **Japanese entries are understood**: "昨日ドトールでコーヒー500円",
  "家賃3万円" or "先週の月曜 映画 1800円" fill in the amount in yen, the
  category, the date and the shop.
- Fixed: amounts with a thousands separator ("1,500") were read as 1.50.
- Fixed: "salary 3000" lost its Salary category.

## 0.9.0 — 2026-10-22

- **日本語, 한국어, 中文（简体） and 中文（繁體）**: Flowtab's screens,
  starter categories, voice entry, the sign-in email and the iPhone
  permission prompts are now in Japanese, Korean and Chinese. Typing or
  saying an entry in these languages understands amounts written as
  digits; dates, categories and currency words are coming next.

## 0.8.1 — 2026-10-22

- Fixed: the amount keypad treated **yen and won** as if they had
  cents, so typing 1 5 0 0 gave ￥15. It now types whole yen and won,
  and installment plans in those currencies split into whole amounts.

## 0.8.0 — 2026-10-21

- **Signing out now erases Flowtab's data from this device.** Everything
  that synced stays in your account and comes back when you sign in
  again. To sign out but keep the data here, choose **Disconnect and
  keep data**.
- Before erasing, Flowtab tells you if some changes haven't synced yet.
- Signing in to a different account on a device that still holds
  another account's data now erases that data first, instead of mixing
  the two accounts.

## 0.7.1 — 2026-10-19

- Fixed: prices ending in 99, like "netflix 16.99" or "café 9,99",
  went to your inbox as uncategorized instead of their category.

## 0.7.0 — 2026-10-16

- **"Dollars" means dollars.** Saying "15 dollars" or typing "$15" no
  longer falls back to your account's currency (like reais). Flowtab
  picks a dollar: your account's own, the last one you used, or the new
  **Dollars ($) mean** setting (Canadian or US). Say "canadian dollars"
  or "US dollars" to be exact.
- **Change the currency and account before saving**: tap them in the
  "Understood" panel.
- **Voice language from Home**: tap the small language chip next to the
  mic (EN, PT, FR…). Switch even while it's listening.
- **CA$ and US$**: once you use more than one dollar currency, amounts
  say which dollar they are instead of a plain "$".
- Ice cream, sorvete, helado and glace now go to **Snacks**.
- Fixed: an account with an empty name was picked for every typed or
  spoken entry.

## 0.6.1 — 2026-10-16

- **Voice entry on iPhone no longer freezes** after an attempt that
  didn't catch anything; the next tap starts fresh. If nothing is
  heard, the app now says so instead of staying silent.
- Saying an amount in **dollars** in Portuguese ("cem dólares em
  combustível") now saves it in US dollars instead of the account's
  currency.

## 0.6.0 — 2026-10-17

Flowtab now speaks your language.

- **Português (Brasil), Español and Français**, alongside English. The
  app follows your device's language, or pick one in Settings →
  Language. Spain and Latin America, and France and Canada, each get
  their own wording where it differs.
- **Your starter categories and accounts follow the language too**:
  Groceries becomes Mercado, Supermercado or Épicerie. Devices on the
  same account can each use a different language. Categories you've
  renamed or created stay exactly as you wrote them.
- Dates and amounts are written the way your region writes them.
- **Voice language** in Settings: speak in a different language from
  the app's, for example the app in English while you say
  "quarenta e cinco no mercado".
- Typing or saying what you spent now understands **Spanish and French**
  too, alongside English and Portuguese ("treinta y cinco en el súper",
  "trente-cinq euros de courses hier").
- **Voice entry on Android** now uses the phone's own speech
  recognition.
- The sign-in email and the iPhone permission prompts are in your
  language.

## 0.5.0 — 2026-10-16

- **Delete account** in Settings: the person who created the account
  can delete it, with all its synced data, from inside the app. Your
  budget stays on your device and keeps working without an account.
  Other devices in the household are signed out and told why, and
  keep what's on them.

## 0.4.0 — 2026-10-15

- **Household** in Settings: everyone in your household and the
  devices they use, in one place. Rename people, add someone who
  doesn't have the app yet, or remove someone. Their past
  transactions keep their name, and you can bring them back.
- **Remove a device** you no longer use. It's signed out and has to
  sign in again before it can sync.
- **Add a device with a QR code**: on a device that's already signed
  in, go to Household → Add a device, then scan the code from the new
  device (Settings → Scan a code from a signed-in device). No email
  needed.

## 0.3.8 — 2026-10-13

- **Fixed**: adding Flowtab to your home screen now names it "Flowtab"
  instead of "App".

## 0.3.6 — 2026-10-13

- **Sync now** in Settings: if you're signed in, you can make Flowtab sync
  right away, even when it already says Connected. It shows the progress
  and tells you if it couldn't finish.
- Settings now shows when your data last synced, how many changes are
  still waiting to upload, and when you're offline.

## 0.3.5 — 2026-10-10

- **Fixed**: in the iPhone and Android apps, sync no longer stops a while
  after you sign in. If you were signed in before this update, sign in
  once more in Settings and it stays signed in from then on.
- If sync ever needs you to sign in again, Flowtab now says so on the
  home screen instead of quietly keeping your entries on the phone.

## 0.3.4 — 2026-10-10

- **Fixed**: on iPhone, the top of the screen no longer sits under the
  clock and status icons.

## 0.3.1 — 2026-10-09

- **A fresh new look**: a new Flowtab icon on your home screen, and a
  matching splash screen.

## 0.3.0 — 2026-10-09

The first public version of Flowtab: a simple, private way to keep track
of what you spend.

- **Type it or say it**: "coffee 4.25" or "almoço 32", in English or
  Portuguese, and Flowtab fills in the amount, category, account and
  date for you to confirm.
- **Works offline**: everything is stored on your device first, so it's
  fast and works without a connection.
- **Every currency side by side**: log each expense in the currency you
  paid in. Totals are kept per currency, never converted.
- **Accounts and categories your way**: group accounts by bank, and
  organise categories into groups.
- **Budgets and insights**: monthly budgets per category, and a trend
  chart of how this month compares.
- **Find anything**: search your expenses and filter by category,
  account, place or date.
- **Split a purchase** across two or more accounts.
- **Scheduled payments**: rent, bills and installment plans show up when
  they're due, and count towards your budgets ahead of time.
- **Share with your household**: pair two phones with a QR code to
  combine your expenses.
- **Sign in with your email** to keep your data in sync across your
  devices.
- **Install it** on your phone or computer, straight from the browser.
