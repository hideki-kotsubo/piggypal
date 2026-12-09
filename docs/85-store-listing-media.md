# 85 — Store listing media and text (App Store + Google Play)

2026-12-08, branch `feat/store-listing`. Fills docs/66 Part E (iOS) and
docs/70 Part E (Android) with the images and text, in en, pt-BR, es and fr.

## What there is

```
npm run store:capture      raw app screens on a demo month (run on the Mac)
npm run store:compose      framed screenshots, feature graphic, icon, listing.txt
npm run store:preview      App Preview videos, iPhone + iPad (MP4 needs ffmpeg: brew install ffmpeg)
npm run store:compose -- --check   text limits only
```

Text lives in `marketing/store/<lang>.md` (`## name`, `## subtitle`,
`## short`, `## promo`, `## keywords`, `## feature`, `## description`,
`## whats_new`, `## screens`). Output goes to `marketing/out/store/`
(git-ignored):

| File | Size | Goes to |
|---|---|---|
| `<lang>/appstore-iphone/NN-*.png` | 1320×2868 | App Store Connect → 6.9" iPhone (smaller iPhones are scaled from it) |
| `<lang>/appstore-ipad/NN-*.png` | 2752×2064 | App Store Connect → 13" iPad, landscape (required since D318 turned iPad on) |
| `<lang>/play-tablet/NN-*.png` | 2560×1440 (16:9) | Play Console → tablet screenshots, 7" and 10" (the same set in both) |
| `<lang>/play-phone/NN-*.png` | 1080×1920 | Play Console → phone screenshots |
| `<lang>/play-feature-graphic.png` | 1024×500 | Play Console → feature graphic |
| `play-icon-512.png` | 512×512 | Play Console → app icon (the App Store takes its icon from the build) |
| `<lang>/appstore-header.png` | 3840×1646 (21:9) | App Store Connect → product page header (iOS 27+) |
| `<lang>/appstore-search.png` | 3840×2560 (3:2) | App Store Connect → search result asset |
| `<lang>/appstore-universal.png` | 5244×2950 (16:9) | App Store Connect → universal asset (both placements, and featuring) |
| `<lang>/app-preview-iphone.mp4` | 886×1920, ~24 s | App Store Connect → App Preview, 6.9" iPhone (also used for 6.7"/6.5") |
| `<lang>/app-preview-ipad.mp4` | 1600×1200, ~24 s | App Store Connect → App Preview, 13" iPad |
| `<lang>/listing.txt` | — | every text field with its length, to paste |

`--guides` also writes `*-guides.png` with Apple's art safe area outlined.

## Decisions

| # | Decision |
|---|---|
| D325 | Store screenshots are captioned frames (headline + one line, the device below), not bare screens. Eight per language, the same order on both stores; the first three are the pitch (type it, every expense, budgets), since search results show only those. |
| D326 | The screens show a lived-in month, not a fresh install: `scripts/store/demo.mts` builds about 70 transactions over 40 days relative to the run date (rent, pay, coffee, groceries, a USD weekend away), goes in through the real import screen (docs/81, `/settings/import`), and four budgets are set through Categories. Home currency per language (CAD, BRL, MXN, CAD) plus USD, so every set shows two currencies. |
| D327 | No third-party names anywhere in store images: generic account names that match the starter accounts (Cash, Checking, Credit card, Travel card), no merchants, no brands in typed entries. App Store 5.2.1 / Play impersonation policy; the social shots' "costco"/"uber" stay social-only. |
| D328 | Play phone screenshots are 1080×1920 (9:16), not the App Store's 1320×2868: Play refuses images longer than 2:1, and 9:16 is what Play recommends for promotion. |
| D329 | The listing text follows the website's rule (docs/61 D232): every claim true in the released app. "Flowtab Sync" isn't mentioned, since the website still says "coming later". Example phrases in descriptions are ones the parser handles today. |
| D330 | Store locales from the four content languages (docs/74): en → App Store en-US + en-CA, Play en-US + en-CA; pt-BR → pt-BR; es → App Store es-MX, Play es-419 (es-ES reuses it for now); fr → fr-CA + fr-FR (Canadian first, D276). ja, ko, zh-Hans and zh-Hant listings wait for their own demo entries and copy review (proposal, not done). |

## App Store creative assets (iOS 27+)

Since iOS 27 the developer uploads a product page header and a search
result asset in App Store Connect (with a version or in the Asset
Library); without a search asset, search falls back to in-app events,
app previews and screenshots. Specs from Apple's "Creative assets
specifications" (read through a summarizing fetch, consistent across
three reads; confirm the safe areas in a browser): header 3840×1646,
safe 1646×661 at (1097, 493); search 3:2, max 3840×2560, safe
2168×1030 at (836, 765); universal 5244×2950, safe 1402×962 at
(1921, 660). PNG, no alpha.

| # | Decision |
|---|---|
| D331 | Header and universal are the brand image, like Apple's examples: the icon's world full bleed (deep teal into mint, its wave ribbons), a white wordmark in the safe area, no phones and no words. iPhone shows only a centre slice of the header, under the back and share buttons. |
| D332 | The search result is the pitch: wordmark, the feature line as headline (white), and the "Understood" panel lifted out of a phone as a card, all inside the safe band; the phone (Transactions) rises from the bottom edge as background. Localized like the screenshots. |

Check all three with App Store Connect's preview tool before submitting.

## Voice and App Preview (2026-12-09)

| # | Decision |
| --- | --- |
| D333 | The voice entry is in the set as screen 2, "Or say it.", right after "Type it." (the feature line split in two). It's the app's real listening panel: `scripts/store/setup.mts` puts a stand-in `SpeechRecognition` into the page (headless Chromium can't hear), which keeps listening until the script hands it a transcript; the transcript then goes through the real parser and preview. Nine screens: the App Store takes up to 10, Play 8, so Play gets the first eight (no Categories). Supersedes D325's "eight per language". |
| D334 | App Preview videos (`scripts/store/preview.mts`): one per language and device, recorded from the real app on the demo month (type an entry, say one, Insights, an account), about 24 s. Apple's rules: 15–30 s (the script refuses anything outside), only footage of the app (no device frame, no hands, no end card), text overlays allowed: the captions are the screenshot headlines, shown briefly, and taps show as a fading ripple. H.264 High 4.0 at ~11 Mbps, 30 fps, with a silent stereo AAC track (not required by the spec, avoids refused uploads). Play's promo video is a YouTube link: the iPhone MP4 can go up as an unlisted video with ads off. |

The script prints each scene's start time; pick the poster frame (default
5 s) from the "understood" scene in App Store Connect. Apple's spec page
was read through a summarising fetch: check the accepted sizes against
App Store Connect when uploading.

## Play tablet, English first (2026-12-09)

| # | Decision |
| --- | --- |
| D335 | Play's tablet screenshots are their own set: 16:9 landscape at 2560×1440 (Play wants 16:9 for large screens, at least 1920×1080, and at least four for tablet recommendations), the wide app full bleed with no caption and no device frame (Google: no extra text on large-screen shots, its layouts can crop it; device imagery discouraged). Captured at 1280×720 @2, the iPad set's seven screens. The 4:3 iPad frames are no longer reused for Play. |
| D336 | The store listing ships in English first; other languages later. `store:capture`, `store:compose` and `store:preview` default to English; `--lang all` (or one language) for the rest. The iPhone "Seven languages" frame is a collage of every language's typed entry, so it needs all four captured; with only English captured it frames the app's language screen instead, and says so. |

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
- App Preview: run `npm run store:preview` on the Mac (MP4 needs
  ffmpeg); this server only writes WebM check copies. Play promo video:
  upload the iPhone MP4 to YouTube (unlisted, monetization off) and paste
  the link.
