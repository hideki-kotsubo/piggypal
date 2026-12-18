# 74 — Social media channels and posting pipeline

Flowtab on Instagram, Facebook, TikTok, Threads, LinkedIn and the rest:
how the accounts are set up, how posts are written and reviewed in four
languages, and how they go out on a schedule. Discussed and built
2026-10-18 on `feat/social-media`.

## The pipeline

```
app/CHANGELOG.md ──► social:from-changelog ──► marketing/posts/<date>-<slug>.md
weekly Claude routine (D280) ─────────────────►        (en · pt-BR · es · fr)
                                                         │  you review, fill approved:
real app (dev server) ──► social:screenshots ──┐         ▼
                                               ├──► social:compose ──► marketing/out/posts/<id>/<lang>-{feed,story}.png
                                               │                        + <lang>-caption.txt
                                               │         ▼
                                               │    upload images (MEDIA_BASE_URL)
                                               │         ▼
                                               └    social:publish --send ──► Ayrshare ──► networks
                                                    (records marketing/published.json)
```

| Command | What it does |
| --- | --- |
| `npm run social:screenshots [-- --url U --lang L --size store --theme dark]` | Fresh install per language in headless Chromium, types six everyday entries through the real parser, captures 7 screens to `marketing/out/screenshots/<lang>/`. Default URL `http://localhost:3001`. Wide sizes (docs/80 layout, 2026-10-30): `--size tablet` (820×1180 @2x), `tablet-landscape` (1180×820 @2x), `ipad` (1032×1376 @2x = App Store 13" iPad, 2064×2752), `ipad-landscape` (2752×2064), `desktop` (1440×900 @2x); they go to `<lang>/<size>/` and add `04b-transaction-detail` (list + detail). |
| `npm run social:compose [-- <post-id>]` | Renders each post into a 1080×1350 feed image and a 1080×1920 story image per language, plus the caption as text. |
| `npm run social:compose -- --profile` | Avatar (1080²) and covers: Facebook, YouTube, LinkedIn, X. |
| `npm run social:from-changelog -- 0.7.0 [date]` | Draft `update` post from a changelog release, English only. |
| `npm run social:publish [-- --from D --days N --send]` | Dry run by default; `--send` schedules approved posts. |

`marketing/out/` is git-ignored (all of it is regenerated). The posts,
`channels.json` and `published.json` are committed.

**Run screenshots and compose on the Mac.** The app uses system fonts
(Charter, SF), so on this Linux server the app screenshots render with
fallback fonts. They're fine for checking the flow, not for publishing.
The post templates load the website's Google Fonts and look the same anywhere.

## Decisions

**D272 — One handle everywhere, reserved now.** Same handle on Instagram,
Facebook Page, TikTok, Threads, YouTube, LinkedIn page, X, Bluesky and
Reddit, including the ones not used yet. It shouldn't contain the domain,
which may still change (docs/61). Instagram must be a Business or Creator
account linked to the Facebook Page, and TikTok a Business account; no
scheduling API can post otherwise.

**D273 — One main account per network, in English.** Four languages ×
six networks would be 24 accounts for one person. English posts go to the
main accounts. A pt-BR second account on Instagram/TikTok is the first
candidate (the user reviews pt-BR and has the Brazilian community);
es and fr get their own only once analytics show traction.
`marketing/channels.json` maps each language to an account; `null` means
none yet, and those languages are skipped at publish time. Profile images
and banners are English, for the main accounts.

**D274 — A post is one Markdown file with all four languages.** Format in
`scripts/social/posts.mts`; start from `marketing/posts/_TEMPLATE.md`.
Templates: `feature` (headline + phone screenshot), `update` (headline,
three bullets, screenshot), `tip` (text only). Every claim must be true
today, same rule as the website (docs/61 D232). In particular, the native
apps aren't in the stores yet, so no "download on the App Store".

**D275 — Nothing publishes without a per-language approval.** `approved:`
lists the languages cleared to go out; drafts from scripts or Claude leave
it empty. The user approves en and pt-BR; es and fr need a native reviewer
first, the same rule as the app's translations (docs/73).

**D276 — French is Canadian French first.** The Canadian market is the
reason for French (Vancouver, en + fr), so post copy uses Québec usage
("souper", "épicerie", "magasiner") and the screenshots use fr-CA.
French amounts take a non-breaking space before `$` (`4,50 $`).

**D277 — Screenshots come from the real app, not mockups.** Each language
gets a fresh browser profile with its language, locale and timezone set,
and its entries are typed in that language, so the parser, categories,
currency and date formats in the screenshots are the real ones. The same
script with `--size store` (440×956 @3x = 1320×2868) makes the App Store
6.9" and Play phone screenshots that docs/66 and docs/70 still need.

**D278 — Ayrshare as the publishing layer, behind one function.** Direct
platform APIs are a trap for one person: Meta needs app review for
publishing, TikTok only allows private posts until an app audit, and X's
API is paid. Ayrshare (one `POST /api/post` with `platforms`,
`mediaUrls`, `scheduleDate`; Profile-Key per extra account) does this
work for us. Swapping to Publer, Buffer or another service means rewriting
`schedule()` in `publish.mts` and nothing else. Media must be at public
https URLs: see "Hosting the images" (D281). **The adapter is
untested**: no account existed when it was written. Do the first `--send`
with one post and check it in Ayrshare's dashboard.

**D306 — Post manually first; Ayrshare is off the table for now
(2026-10-27, amends D278).** Ayrshare's price doesn't fit yet. For the
first weeks posts go out by hand, through each network's own scheduler
or a dashboard, using the images and captions from `social:compose`;
that's also when the content and timing are still being tuned.
Automation comes later, through one of two cheaper routes, decided then:
**Upload-Post** (API in Ayrshare's style, free tier of about 10 uploads a
month, low paid plans; only `schedule()` changes) or **Postiz
self-hosted** (open source, Docker, free, has a web calendar and a REST
API, but needs our own developer app on each network: LinkedIn's
Community Management approval and TikTok's audit can take weeks, X bills
per post either way). `publish.mts` keeps its Ayrshare adapter until
then and stays a dry run.

Posting the first one by hand (2026-10-29) showed one caption doesn't fit
every network: "Link in bio" is Instagram-only, and X and Bluesky stop at
280/300 characters. So each language section now also has `short:` (the
X/Bluesky text, link included; `posts.mts` rejects it over the limit,
counting as X does) and `alt:` (the image description), and
`captionFor()` derives Facebook/LinkedIn from `caption:` (the link instead
of "Link in bio", three hashtags). `social:compose` writes them all to
one `<lang>-captions.txt` per post to copy from; `publish.mts` sends each
distinct text in its own request.

**D279 — TikTok and YouTube Shorts need video.** Image posts skip them,
with a note in the dry run. Next step for those two: short screen
recordings of real entries, captioned per language (Playwright can record
video of the same flow as the screenshots), or templated clips. Videos
with a face and voice perform best; that part is the user's.

2026-10-31: `npm run social:videos` makes the first of those, two silent
9:16 clips per language from a fresh install, framed like the story
images with a hook on top: `type-it` (type "coffee 4.50", see what was
understood, Save; ~8 s) and `languages` (tap through the languages, the
screen relabels itself, back to the clip's own; ~13 s, zoomed on the top
of the screen). Chrome's screencast records the app; each frame is drawn
in the brand page and piped to ffmpeg. MP4 (H.264) needs ffmpeg on the
PATH (`brew install ffmpeg` on the Mac); without it the script falls back
to WebM through Playwright's own ffmpeg, which is only good for checking.
`ffmpeg-static` was considered and dropped: its install script downloads a
binary. Sound is added in TikTok/Instagram, where trending audio helps.
Also posted to Instagram Reels and YouTube Shorts.

**D280 — A weekly Claude routine drafts, the user approves.** Every Friday
a scheduled Claude session reads `app/CHANGELOG.md`, `marketing/posts/`
and this doc, and adds the next week's three posts (Tue/Thu/Sat, 09:00
Pacific) in all four languages with `approved:` empty, on a branch.
The user reviews (5–10 minutes), fills `approved:`, merges, and runs
compose + publish. The prompt is `marketing/ROUTINE.md`. Not set up
yet: it needs this branch merged and pushed so a cloud session can
clone it.

## Accounts

**D305 — The accounts as created (2026-10-23).** Handle `myflowtab`
wherever it was free; display name **Flowtab** everywhere. The website
footer ("Follow" row, every page) and the homepage's Organization
structured data (`sameAs`) list the live ones; update both when this
table changes.

| Network | Account | Notes |
| --- | --- | --- |
| TikTok | [@myflowtab](https://www.tiktok.com/@myflowtab) | Personal account: Business now requires company registration documents, which a sole proprietor doesn't have. Full music library, which suits video. |
| X | [@myflowtab](https://x.com/myflowtab) | |
| Bluesky | [@myflowtab.com](https://bsky.app/profile/myflowtab.com) | Domain handle, via a `_atproto` TXT record on myflowtab.com. |
| LinkedIn | [company/myflowtab](https://www.linkedin.com/company/myflowtab/) | Admin: the user's personal profile, which lists Founder, Flowtab. |
| Facebook | [facebook.com/myflowtab](https://www.facebook.com/myflowtab) | Page under the user's personal Facebook. |
| Reddit | [u/flowtab](https://www.reddit.com/user/flowtab), [r/flowtab](https://www.reddit.com/r/flowtab/) | u/myflowtab belongs to an unrelated 18+ account. Not posted to by `social:publish`; promotion happens from the user's own account, disclosed. |
| YouTube | [@myflowtab](https://www.youtube.com/@myflowtab) | Brand Account channel under `flowtabit@gmail.com` (Google wouldn't verify another account with the user's phone). Public contact `social@myflowtab.com`. |
| Instagram | [@flowtabapp](https://www.instagram.com/flowtabapp/) | The first account (`myflowtab`) was disabled by Meta on 2026-10-23, one day after sign-up, with no review offered. Re-created 2026-10-29 from Meta Business Suite, linked to the Facebook Page (category App Page), with a quiet first week before posting; `myflowtab` stays held by the disabled account. Posts from Business Suite with Facebook unticked. |
| Threads | [@flowtabapp](https://www.threads.com/@flowtabapp) | Logged in with the Instagram account (2026-11-07); uses the X/Bluesky short text. |

The login email is `social@myflowtab.com` everywhere except YouTube.
Birthdays are the user's real one (identity checks compare them).

## Content plan

Cadence: three posts a week, Tue/Thu/Sat at 09:00 Pacific. Three good
posts a week beat a daily AI post, which tends to get little reach and
can look like spam. Rotate five themes:

1. **Product updates.** From the changelog (`social:from-changelog`).
2. **How-tos.** Typed and voice entry, split purchases, scheduled
   payments, household sharing, multi-currency.
3. **Money tips.** Arithmetic and habits, not financial advice: no
   investment, tax or debt recommendations.
4. **Building in public.** One person in Vancouver building a budgeting
   app. Real photos beat the text template here.
5. **Community.** Brazilians, Latin Americans and francophones in Canada;
   travel and living in more than one currency.

**D324 — Two teaching series and a weekly rhythm (2026-11-16).** The
user asked for posts that teach: how to use the app, and money habits
(why small spends matter, am I spending more than I earn, how to get more
control). From the batch starting Nov 28 the week runs **Tuesday: How to
use Flowtab** (one feature, step by step), **Thursday: Money habits**
(one habit, ending with how Flowtab helps) and **Saturday: one of the
other themes** (update, building in public, community). The line stays
habits and arithmetic: tracking, comparing money in and out, giving a
category a ceiling; never what to invest in, which debt to pay, or tax.
Teaching posts are **carousels** (`template: carousel`, 2-8 slides, each
with an optional app screen): they suit a few steps better than one image
and get saved and shared most on Instagram and LinkedIn. `social:compose`
renders the cover (the feed image, with "Swipe →"), the slides, an end
slide with the link, and the same slides as `<lang>-carousel.pdf` for
LinkedIn, which shows carousels only as document posts; the captions file
says which images go where (X and Bluesky take four). Two screenshots
were added for them: `09-categories` (what each category spent this
month) and `10-account` (an account's page after a salary is logged, so
"This month" shows In and Out).

First two weeks, re-dated 2026-10-27 to start Tue Nov 3, then on
2026-10-29 (all six approved for English) moved earlier so the brand
accounts aren't empty when the founder posts send people to them; Tue
Nov 3 stays launch day: `2026-10-29-type-it-or-say-it`,
`2026-10-31-small-spends`, `2026-11-03-built-in-vancouver`,
`2026-11-05-seven-languages`, `2026-11-10-no-bank-login`,
`2026-11-12-every-day-added-up`. Instagram (re-created 2026-10-29)
joins from about Nov 5, after a quiet first week. The Nov 5 slot was
missed and posted Sat Nov 7 instead (with Instagram's and Threads'
first posts), so the last two moved one slot each.

Next two weeks, drafted 2026-11-11 (all `approved:` empty, en with
`short:`/`alt:`): `2026-11-14-subscriptions` (money tip),
`2026-11-17-big-screen` (update: 0.15.0/0.15.1 wide layout), `2026-11-19-only-me`
(how-to: household and Only me), `2026-11-21-how-it-reads` (building in
public: the on-device parser), `2026-11-24-two-currencies` (community),
`2026-11-26-pick-your-number` (money tip, the day before Black Friday).
All text cards: on a fresh install Insights and Accounts look too empty to
show. Videos and their captions: `marketing/videos.md`, with a third clip,
`three-entries`. Checking the examples against the parser found that
"500 MXN", "pesos" and "50 EUR" don't set the currency ("50 €", "50 USD",
"R$ 50" and "50 dólares" do) and that "headphones" is filed under Phone.

Nov 28 – Dec 12, drafted 2026-11-16 in the D324 rhythm (all `approved:`
empty): `2026-11-28-small-spends-add-up` (habit, carousel),
`2026-12-01-your-first-entry` (how-to, carousel),
`2026-12-03-in-versus-out` (habit, carousel), `2026-12-05-travel-currency`
(community, tip), `2026-12-08-fix-what-it-understood` (how-to, carousel),
`2026-12-10-find-your-leak` (habit, carousel), `2026-12-12-bills-you-know`
(habit, tip). Parser gaps found while checking them: Canadian
"paycheque" isn't an income word, "5000 JPY" doesn't set yen ("1200円"
does), Spanish "comida" gets no category.

Dec 15 – Jan 2, drafted 2026-12-08 in a worktree (all `approved:` empty):
`2026-12-15-add-your-rent-once` (how-to: scheduled payments, carousel),
`2026-12-17-holiday-category` (habit: a "Holidays" category, carousel),
`2026-12-19-installments` (community: instalment plans, card),
`2026-12-22-split-a-purchase` (how-to, carousel), `2026-12-24-24-hour-pause`
(habit, card), `2026-12-26-flowtab-2026` (building in public, card),
`2026-12-29-say-it` (how-to: voice entry, carousel),
`2026-12-31-one-habit-for-2027` (habit, carousel) and
`2027-01-02-happy-new-year` (community, card). New screenshot
`11-new-schedule` (the empty New schedule form). Checked against the app:
a category the user creates is matched by its name in an entry ("holidays
gift 40"), accents included; number words parse wrong ("coffee four fifty"
→ 4.00, also in pt and fr), so voice examples use digits.

**Revised 2026-12-18, before any of it was approved.** The phone apps
were never announced: Android has been on Google Play since 2026-11-19,
and the iPhone app is on the App Store (0.14.1 live, 0.25 in review). New
`2026-12-19-on-your-phone` takes the next Saturday; `holiday-category`
moves to Dec 22, `split-a-purchase` to Dec 29 (now with the `12-record`
screenshot), `add-your-rent-once` to Jan 5 (steps rewritten for the 0.23
form), `installments` to Jan 9, `say-it` to Jan 19; the year-in-review
drops "apps are coming" and adds transfers, refunds and insurance. New for
January: `2027-01-07-card-payment-isnt-spending` (habit: transfers),
`2027-01-12-log-a-refund` (how-to), `2027-01-14-match-your-balance`
(habit: Update balance), `2027-01-16-insurance-claims` (update). Posts
about features newer than the live iPhone app say **POST ONLY once the
iPhone app 0.25 (or later) is live** in their comment: the card-payment,
refund, balance, insurance and voice posts (voice also because of the
iOS 27 WebKit bug, docs/16). Image text now uses curly quotes: the display
font draws a straight `"` as a closing quote. Parser gap found: "paid visa
500 from checking" is saved as an expense, not a transfer ("moved 500 from
checking to visa" works). The 0.7.0 update post was dropped (stale
by then); `no-bank-login` replaces it. Japanese, Korean and Chinese
(docs/76) were first held out of posts until native reviewers checked
them; dropped the same day after the user's tests with real users found
no misparses, so every post and the website now list all seven languages
(`four-languages` became `seven-languages`). `built-in-vancouver` speaks in the user's own voice (Brazilian,
Vancouver, spending in several currencies, why the app exists) and goes
out the same day as the user's personal LinkedIn post
(`marketing/launch/`); it needs their check before anything else.

## Hosting the images

**D281 — Images are served from `social.myflowtab.com`.** The scheduling
API takes public `https://` links, not uploads, and the networks fetch the
image from the link when posting. A subdomain on the production server
serving a plain folder (no git checkout) keeps them apart from `website/`,
so a website deploy can't remove them, gets its own cache and robots
headers, and can move to a bucket or CDN later by changing DNS only.
Generated images are never committed. Supersedes the Azure Storage
example this section had before (2026-10-19).

One-time setup on the production server:

1. DNS: `social.myflowtab.com` → the production server.
2. `mkdir -p /var/www/social` and an nginx server block:

   ```
   server {
       server_name social.myflowtab.com;
       root /var/www/social;
       autoindex off;
       location / {
           try_files $uri =404;
           add_header X-Robots-Tag "noindex" always;
           add_header Cache-Control "public, max-age=31536000, immutable";
       }
   }
   ```

3. Certificate: `certbot --nginx -d social.myflowtab.com`. Plain http is
   rejected by the networks.

After each compose, from the machine that ran it:

```
rsync -av marketing/out/posts/ <user>@<prod-server>:/var/www/social/
```

`MEDIA_BASE_URL=https://social.myflowtab.com`. `publish.mts` checks every
image with a HEAD request before scheduling.

`immutable` means an image must never change at the same URL: to fix an
image after uploading it, rename the post file (new id, new URL) or drop
`immutable`. Posts already published don't matter, the networks keep
their own copy. A domain move adds this host to docs/61's checklist.

## Release checklist addition

After `deploy-app.sh` releases a version with user-visible changes:
`npm run social:from-changelog -- <version>`, edit the draft, translate,
approve, compose, publish.

## Found while building

The screenshot run exercises the real app in four languages, and turned up
these:

1. **Parser bug: the starter keyword "99" matches inside amounts.**
   `seed.ts` seeds `99` (the Brazilian ride app) for Rideshare, and user
   keywords match as substrings, so "netflix 16.99", "coffee 9.99" or
   "gas 199" match Rideshare as well and go to the inbox as ambiguous.
   Fixed separately on `fix/parser-99-keyword`.
2. **Insights' trend chart is hardcoded to CAD** (`TrendSparkline.tsx`
   `PRIMARY_CURRENCY`). A user spending in reais sees "Últimos 30 dias
   (CAD) $ 0,00". Not fixed.
3. **A fresh install defaults to CAD whatever the locale**
   (`store.tsx`, last used currency or `'CAD'`), so a new user in Brazil
   sees CAD until they type "R$" once. Not fixed.
4. **The entry placeholder is cut off in pt-BR and fr at 390px** ("digite
   ou fale o que você ga…"). Not fixed.
