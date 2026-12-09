# 85 — Store listing media and text (App Store + Google Play)

2026-12-08, branch `feat/store-listing`. Fills docs/66 Part E (iOS) and
docs/70 Part E (Android) with the images and text, in en, pt-BR, es and fr.

## What there is

```
npm run store:capture      raw app screens on a demo month (run on the Mac)
npm run store:compose      framed screenshots, feature graphic, icon, listing.txt
npm run store:compose -- --check   text limits only
```

Text lives in `marketing/store/<lang>.md` (`## name`, `## subtitle`,
`## short`, `## promo`, `## keywords`, `## feature`, `## description`,
`## whats_new`, `## screens`). Output goes to `marketing/out/store/`
(git-ignored):

| File | Size | Goes to |
|---|---|---|
| `<lang>/appstore-iphone/NN-*.png` | 1320×2868 | App Store Connect → 6.9" iPhone (smaller iPhones are scaled from it) |
| `<lang>/appstore-ipad/NN-*.png` | 2752×2064 | App Store Connect → 13" iPad, landscape (required since D318 turned iPad on); also Play → tablet screenshots (7" and 10") |
| `<lang>/play-phone/NN-*.png` | 1080×1920 | Play Console → phone screenshots |
| `<lang>/play-feature-graphic.png` | 1024×500 | Play Console → feature graphic |
| `play-icon-512.png` | 512×512 | Play Console → app icon (the App Store takes its icon from the build) |
| `<lang>/listing.txt` | — | every text field with its length, to paste |

## Decisions

| # | Decision |
|---|---|
| D325 | Store screenshots are captioned frames (headline + one line, the device below), not bare screens. Eight per language, the same order on both stores; the first three are the pitch (type it, every expense, budgets), since search results show only those. |
| D326 | The screens show a lived-in month, not a fresh install: `scripts/store/demo.mts` builds about 70 transactions over 40 days relative to the run date (rent, pay, coffee, groceries, a USD weekend away), goes in through the real import screen (docs/81, `/settings/import`), and four budgets are set through Categories. Home currency per language (CAD, BRL, MXN, CAD) plus USD, so every set shows two currencies. |
| D327 | No third-party names anywhere in store images: generic account names that match the starter accounts (Cash, Checking, Credit card, Travel card), no merchants, no brands in typed entries. App Store 5.2.1 / Play impersonation policy; the social shots' "costco"/"uber" stay social-only. |
| D328 | Play phone screenshots are 1080×1920 (9:16), not the App Store's 1320×2868: Play refuses images longer than 2:1, and 9:16 is what Play recommends for promotion. |
| D329 | The listing text follows the website's rule (docs/61 D232): every claim true in the released app. "Flowtab Sync" isn't mentioned, since the website still says "coming later". Example phrases in descriptions are ones the parser handles today. |
| D330 | Store locales from the four content languages (docs/74): en → App Store en-US + en-CA, Play en-US + en-CA; pt-BR → pt-BR; es → App Store es-MX, Play es-419 (es-ES reuses it for now); fr → fr-CA + fr-FR (Canadian first, D276). ja, ko, zh-Hans and zh-Hant listings wait for their own demo entries and copy review (proposal, not done). |

## Found while building

- Insights' trend chart was hardcoded to CAD (docs/74's list), so pt-BR and
  es frames showed a flat zero line. Fixed: `lib/trendCurrency.ts` picks the
  currency with the most expenses in the 30 days, CAD when there are none;
  docs/10's "primary currency" setting would replace it. Needs an app
  release (Unreleased note written).
- The import's account-kind guess (`guessAccountKind`) didn't know French
  or Spanish ("Carte de crédit", "Tarjeta", "Ahorros", "Espèces"), so
  those became checking accounts. Words added, with tests.
- es parser: "comida" (lunch) isn't a keyword, so "comida 185" goes to the
  inbox (already in the social memory's gap list). The store shot types
  "cena" instead.

## Open / next

- **Run on the Mac.** The app uses system fonts (Charter, SF); a Linux run
  (this server) renders fallbacks. `npm run dev:app` (or point `--url` at a
  dev server), then `npm run store:capture && npm run store:compose`. Run it
  after about the 10th of a month, so "this month" (budgets, account page)
  has some days in it.
- Scheduled payments aren't in the set yet: creating one needs the
  schedule form driven step by step. Worth adding (installments/parcelado
  is a selling point for pt-BR).
- User review: the pt-BR copy (native), es and fr copy, captions, keywords.
- App Store: the App Privacy answers and age rating are in docs/66 Part E;
  Play's Data safety in docs/70 Part E. Unchanged here.
- Optional later: an App Preview video (15–30 s, from `social:videos`'
  type-it clip) and a Play promo video (YouTube link).
