// docs/85 — store listing images and text, one set per language, from
// store:capture's raw screens and marketing/store/<lang>.md. Same brand
// templates as social:compose (brand.mts).
//
//   npm run store:compose                  English (the listing ships in English first)
//   npm run store:compose -- --lang fr     one language; --lang all for every language
//   npm run store:compose -- --check       only check the text limits
//
// Writes marketing/out/store/ (git-ignored):
//   <lang>/appstore-iphone/NN-<screen>.png  1320×2868, App Store 6.9" iPhone
//   <lang>/appstore-ipad/NN-<screen>.png    2752×2064, App Store 13" iPad (landscape)
//   <lang>/play-tablet/NN-<screen>.png      2560×1440, Play tablet screenshots (16:9, the app full bleed: no caption, no frame)
//   <lang>/play-phone/NN-<screen>.png       1080×1920, Play phone (9:16; Play allows at most 2:1)
//   <lang>/play-feature-graphic.png         1024×500
//   <lang>/appstore-header.png              3840×1646, App Store product page header (iOS 27+)
//   <lang>/appstore-search.png              3840×2560, App Store search result asset
//   <lang>/appstore-universal.png           5244×2950, one asset for both placements
//   (--guides also writes *-guides.png with Apple's art safe area outlined)
//   <lang>/listing.txt                      every text field with its length, for pasting
//   play-icon-512.png                       Play's hi-res icon (the App Store takes the icon from the build)
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser } from 'playwright';
import { dataUri, escape, ICON, LOGO, page } from '../social/brand.mts';
import { LANGUAGES, type Language } from '../social/languages.mts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(root, 'marketing/out/store');

// ---- listing text ----
// Character limits, App Store Connect and Play Console (2026).
const LIMITS: Record<string, { max: number; where: string }> = {
  name: { max: 30, where: 'App Store name, Play title' },
  subtitle: { max: 30, where: 'App Store subtitle' },
  short: { max: 80, where: 'Play short description' },
  promo: { max: 170, where: 'App Store promotional text' },
  keywords: { max: 100, where: 'App Store keywords' },
  description: { max: 4000, where: 'App Store + Play description' },
  whats_new: { max: 4000, where: 'App Store "What\'s New" / Play release notes (Play: 500)' },
  feature: { max: 60, where: 'Play feature graphic line' },
};

interface Screen {
  id: string;
  headline: string;
  sub: string;
}
interface Listing {
  fields: Record<string, string>;
  screens: Screen[];
}

function loadListing(lang: Language): Listing {
  const text = readFileSync(path.join(root, 'marketing/store', `${lang}.md`), 'utf8');
  const fields: Record<string, string> = {};
  for (const part of text.split(/^## /m).slice(1)) {
    const nl = part.indexOf('\n');
    fields[part.slice(0, nl).trim()] = part.slice(nl + 1).trim();
  }
  const screens = (fields.screens ?? '')
    .split('\n')
    .filter((l) => l.includes('|'))
    .map((l) => {
      const [id, headline, sub] = l.split('|').map((s) => s.trim());
      return { id, headline, sub };
    });
  delete fields.screens;
  return { fields, screens };
}

// [field, problem] for everything over a limit or missing.
function checkListing(lang: Language, l: Listing): string[] {
  const problems: string[] = [];
  for (const [field, { max }] of Object.entries(LIMITS)) {
    const v = l.fields[field];
    if (!v) problems.push(`${lang}: ${field} is missing`);
    else if ([...v].length > max) problems.push(`${lang}: ${field} is ${[...v].length} characters, max ${max}`);
  }
  if (l.fields.keywords?.includes(', ')) problems.push(`${lang}: keywords — no spaces after commas, they count`);
  if (l.fields.whats_new && [...l.fields.whats_new].length > 500) problems.push(`${lang}: whats_new over Play's 500`);
  if (l.screens.length < 3 || l.screens.length > 10) problems.push(`${lang}: ${l.screens.length} screens, want 3–10 (the App Store takes 10)`);
  return problems;
}

function listingTxt(lang: Language, l: Listing): string {
  return Object.keys(LIMITS)
    .map((f) => {
      const v = l.fields[f] ?? '';
      return `===== ${f} (${[...v].length}/${LIMITS[f].max}) — ${LIMITS[f].where} =====\n\n${v}\n`;
    })
    .join('\n');
}

// ---- frames ----
type Frame = 'iphone' | 'ipad' | 'play';
const FRAME: Record<Frame, { w: number; h: number; raw: 'phone' | 'ipad'; dir: string }> = {
  iphone: { w: 1320, h: 2868, raw: 'phone', dir: 'appstore-iphone' },
  ipad: { w: 2752, h: 2064, raw: 'ipad', dir: 'appstore-ipad' },
  play: { w: 1080, h: 1920, raw: 'phone', dir: 'play-phone' },
};
const RAW_RATIO = { phone: 956 / 440, ipad: 1032 / 1376 };
// Screens the iPad set leaves out: the collage is phone screens (iPad
// screenshots must show the iPad app), and the wide Accounts screen is
// already in "account" (list + the open account side by side).
const NOT_ON_IPAD = new Set(['languages', 'accounts']);
// Play's tablet screenshots (16:9, 2560×1440): the wide app as it is,
// full bleed. Google asks large-screen shots for no extra text (its
// layouts can crop it) and advises against device imagery; at least four
// make the app eligible for recommendations on tablets. Same screens as
// the iPad set.
const PLAY_TABLET = { dir: 'play-tablet', raw: 'tablet' } as const;
// Play takes 8 phone screenshots, the App Store 10: Play gets the first 8.
const PLAY_MAX = 8;
// The "languages" collage: the typed entry and what was understood, cut
// from each language's "understood" shot (fractions of its height).
const PANEL = { top: 0.652, bottom: 0.878 };
// The whole panel down to its Save button, for the search result card.
const PANEL_FULL = { top: 0.652, bottom: 0.975 };
const LANGUAGE_NAMES: Record<Language, string> = { en: 'English', 'pt-BR': 'Português', es: 'Español', fr: 'Français' };

function rawFile(lang: Language, size: 'phone' | 'ipad' | 'tablet', id: string): string {
  const file = path.join(OUT, 'raw', lang, size, `${id}.png`);
  if (!existsSync(file)) throw new Error(`no ${path.relative(root, file)} — run npm run store:capture`);
  return file;
}

// Caption on top, the whole device (or the collage) below it, centred in
// what's left.
let warnedCollage = false;
function frameHtml(lang: Language, frame: Frame, s: Screen): string {
  const { w, h, raw } = FRAME[frame];
  const u = w / 100; // one percent of the width
  const tablet = raw === 'ipad';
  const h1 = Math.round(tablet ? h * 0.05 : u * (frame === 'play' ? 7.4 : 8.2));
  const sub = Math.round(h1 * 0.46);
  const padTop = Math.round(h * (tablet ? 0.05 : frame === 'play' ? 0.055 : 0.06));
  const lines = tablet ? 1 : 2; // headline lines to make room for
  const textH = Math.round(padTop + h1 * 1.15 * lines + sub * 1.4 + (tablet ? h1 * 0.6 : u * 6));
  const availH = h - textH - Math.round(h * 0.045);
  const vars = `--pad: ${padTop}px ${Math.round(u * 7)}px 0; --h1: ${h1}px; --subsize: ${sub}px;`;
  const caption = `<div style="height:${textH - padTop}px;text-align:center">
       <h1>${escape(s.headline)}</h1>
       <p class="sub" style="margin-top:${Math.round(sub * 0.5)}px">${escape(s.sub)}</p>
     </div>`;

  // The collage needs every language's capture; an English-only run
  // frames the app's own language screen instead.
  const collage = LANGUAGES.every((l) => existsSync(path.join(OUT, 'raw', l, 'phone', 'understood.png')));
  if (s.id === 'languages' && !collage && !warnedCollage) {
    warnedCollage = true;
    console.log('languages: not every language is captured, so the frame shows the language screen (npm run store:capture -- --lang all for the collage)');
  }
  if (s.id === 'languages' && collage) {
    const gap = Math.round(u * 2.4);
    const cut = PANEL.bottom - PANEL.top;
    const cardW = Math.min(Math.round(w * 0.84), Math.round((availH - gap * 3) / (LANGUAGES.length * cut * RAW_RATIO.phone)));
    const cardH = Math.round(cardW * cut * RAW_RATIO.phone);
    const imgH = Math.round(cardW * RAW_RATIO.phone);
    const cards = LANGUAGES.map(
      (l) => `<div style="position:relative;width:${cardW}px;height:${cardH}px;overflow:hidden;border-radius:${Math.round(u * 4)}px;
          background:var(--surface);box-shadow:0 2px 4px rgba(15,26,23,.08),0 24px 48px rgba(15,26,23,.14)">
          <img src="${dataUri(rawFile(l, 'phone', 'understood'))}" alt="" style="position:absolute;left:0;top:${-Math.round(imgH * PANEL.top)}px;width:${cardW}px;height:${imgH}px">
          <span class="tag" style="position:absolute;right:${Math.round(u * 3)}px;top:${Math.round(u * 2.2)}px;font-size:${Math.round(u * 2.6)}px;
            padding:${Math.round(u * 0.8)}px ${Math.round(u * 2)}px;border-radius:999px;background:var(--flow-soft)">${LANGUAGE_NAMES[l]}</span>
        </div>`,
    ).join('');
    return page(lang, w, h, vars, `${caption}<div style="flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:${gap}px;padding-bottom:${Math.round(h * 0.045)}px">${cards}</div>`);
  }

  const bezel = Math.round(u * (tablet ? 0.8 : 1.9));
  const radius = Math.round(u * (tablet ? 2.4 : 9.5));
  const devW = Math.min(Math.round(w * (tablet ? 0.86 : 0.8)), Math.round(availH / RAW_RATIO[raw]));
  const devH = Math.round(devW * RAW_RATIO[raw]);
  return page(
    lang,
    w,
    h,
    vars,
    `${caption}
     <div style="flex:1;display:grid;place-items:center;padding-bottom:${Math.round(h * 0.045)}px">
       <div class="phone" style="width:${devW + bezel * 2}px;height:${devH + bezel * 2}px;border-width:${bezel}px;border-radius:${radius}px">
         <img src="${dataUri(rawFile(lang, raw, s.id === 'languages' ? 'language' : s.id))}" alt="">
       </div>
     </div>`,
  );
}

// Play's feature graphic: logo and line on the left, the "understood"
// panel on the right. Play may lay its own UI over the edges, so nothing
// important sits within 40px of them.
function featureHtml(lang: Language, l: Listing): string {
  return page(
    lang,
    1024,
    500,
    '--pad: 0;',
    `<div style="height:100%;display:grid;grid-template-columns:1fr 330px;align-items:center;padding:0 0 0 72px;gap:24px">
       <div>
         <img src="${LOGO}" alt="" style="height:58px;width:auto;display:block;margin-bottom:30px">
         <h1 style="font-size:44px;line-height:1.12">${l.fields.feature
           .split(/(?<=[.!?])\s+/)
           .map((line) => `<span style="display:block;white-space:nowrap">${escape(line)}</span>`)
           .join('')}</h1>
       </div>
       <div style="height:100%;position:relative;overflow:hidden">
         <div class="phone" style="position:absolute;left:20px;bottom:36px;width:280px;height:${Math.round(280 * RAW_RATIO.phone)}px;border-width:9px;border-radius:44px">
           <img src="${dataUri(rawFile(lang, 'phone', 'understood'))}" alt="">
         </div>
       </div>
     </div>`,
  );
}

// ---- App Store creative assets (iOS 27+): product page header, search
// result, and the universal asset that serves both. Specs from App Store
// Connect's "Creative assets specifications": PNG, no alpha; everything
// that matters inside the art safe area, background art may fill the rest.
type Creative = 'header' | 'search' | 'universal';
const CREATIVE: Record<Creative, { w: number; h: number; safe: [number, number, number, number] }> = {
  header: { w: 3840, h: 1646, safe: [1097, 493, 1646, 661] }, // 21:9
  search: { w: 3840, h: 2560, safe: [836, 765, 2168, 1030] }, // 3:2
  universal: { w: 5244, h: 2950, safe: [1921, 660, 1402, 962] }, // 16:9
};

// A phone frame at (x, y) and width w, showing a raw screen.
function phoneAt(lang: Language, screen: string, x: number, y: number, w: number): string {
  const bezel = Math.round(w * 0.024);
  const h = Math.round(w * RAW_RATIO.phone);
  return `<div class="phone" style="position:absolute;left:${x}px;top:${y}px;width:${w + bezel * 2}px;height:${h + bezel * 2}px;
    border-width:${bezel}px;border-radius:${Math.round(w * 0.12)}px;box-shadow:0 30px 120px rgba(4,40,34,.45)">
    <img src="${dataUri(rawFile(lang, 'phone', screen))}" alt=""></div>`;
}

const WORDMARK_FILE = path.join(root, 'docs/logo/v2-wordmark.png');
const WORDMARK_RATIO = 841 / 332;
// The wordmark as one flat colour (it's green + grey on transparent).
function wordmark(height: number, color = '#ffffff'): string {
  const uri = dataUri(WORDMARK_FILE);
  return `<div style="width:${Math.round(height * WORDMARK_RATIO)}px;height:${height}px;background:${color};
    -webkit-mask:url(${uri}) center/contain no-repeat;mask:url(${uri}) center/contain no-repeat"></div>`;
}

// The icon's world, full bleed: deep teal into mint, with its wave
// ribbons (pale mint over deep teal) swept across the canvas.
function brandGround(w: number, h: number, waveTop: number, waveH: number): string {
  const ribbon = (y0: number, amp: number, thick: number, fill: string, op: number, phase: number) => {
    const pts = (off: number) => {
      const n = 6;
      let d = '';
      for (let i = 0; i <= n; i++) {
        const x = (i / n) * (w + 400) - 200;
        const y = y0 + off + Math.sin(i * 1.15 + phase) * amp;
        d += i === 0 ? `M${x},${y}` : ` S${x - w / n / 2},${y} ${x},${y}`;
      }
      return d;
    };
    const top = pts(0);
    // The bottom edge, drawn back to front.
    const back: string[] = [];
    for (let i = 6; i >= 0; i--) {
      const x = (i / 6) * (w + 400) - 200;
      const y = y0 + thick + Math.sin(i * 1.15 + phase) * amp * 1.1;
      back.push(i === 6 ? `L${x},${y}` : `S${x + w / 6 / 2},${y} ${x},${y}`);
    }
    return `<path d="${top} ${back.join(' ')} Z" fill="${fill}" opacity="${op}"/>`;
  };
  const t = waveTop;
  const u = waveH;
  return `<div style="position:absolute;inset:0;background:linear-gradient(160deg,#0b3f3b 0%,#125251 32%,#1f9e82 70%,#5fe3a6 100%)"></div>
    <svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" style="position:absolute;inset:0">
      ${ribbon(t, u * 0.16, u * 0.34, '#c9f7e2', 0.22, 0.4)}
      ${ribbon(t + u * 0.18, u * 0.2, u * 0.3, '#e6fff4', 0.32, 1.1)}
      ${ribbon(t + u * 0.42, u * 0.18, u * 0.26, '#9ef0c9', 0.35, 1.9)}
      ${ribbon(t + u * 0.62, u * 0.16, u * 0.34, '#073a33', 0.55, 2.4)}
    </svg>`;
}

function guide(c: Creative): string {
  const [x, y, w, h] = CREATIVE[c].safe;
  return `<div style="position:absolute;z-index:9;left:${x}px;top:${y}px;width:${w}px;height:${h}px;outline:6px dashed #ff5a5f"></div>`;
}

function creativeHtml(lang: Language, l: Listing, c: Creative, guides: boolean): string {
  const { w, h, safe } = CREATIVE[c];
  const [sx, sy, sw, sh] = safe;
  const white = 'color:#ffffff';
  let body = '';
  if (c === 'search') {
    // Headline left. Right: the phone rising from the bottom edge (a full
    // Transactions list),
    // and the "Understood" panel lifted out of it as a card, inside the
    // safe band: the first-hand moment of typing an expense.
    const cardW = 1040;
    const cut = PANEL_FULL.bottom - PANEL_FULL.top;
    const imgH = Math.round(cardW * RAW_RATIO.phone);
    const cardH = Math.round(imgH * cut);
    const cardX = sx + sw - cardW;
    const cardY = Math.round(sy + (sh - cardH) / 2);
    const [headline, ...rest] = l.fields.feature.split(/(?<=[.!?])\s+/);
    body = `${brandGround(w, h, h * 0.62, h * 0.5)}
      ${phoneAt(lang, 'transactions', cardX + 40, sy - 210, 980)}
      <div style="position:absolute;left:${cardX}px;top:${cardY}px;width:${cardW}px;height:${cardH}px;overflow:hidden;border-radius:56px;
        background:#fff;box-shadow:0 40px 140px rgba(4,40,34,.5)">
        <img src="${dataUri(rawFile(lang, 'phone', 'understood'))}" alt="" style="position:absolute;left:0;top:${-Math.round(imgH * PANEL_FULL.top)}px;width:${cardW}px;height:${imgH}px">
      </div>
      <div style="position:absolute;left:${sx}px;top:${sy}px;width:${sw - cardW - 140}px;height:${sh}px;display:flex;flex-direction:column;justify-content:center;gap:44px">
        ${wordmark(120)}
        <h1 style="font-size:150px;line-height:1.02;${white}">${escape(headline)}</h1>
        <p style="font-size:64px;line-height:1.2;margin:0;${white};opacity:.92;font-family:var(--display);font-weight:600">${escape(rest.join(' '))}</p>
      </div>`;
  } else {
    // header / universal: the brand image, wordmark centred in the safe area.
    const mark = c === 'header' ? 380 : 360;
    body = `${brandGround(w, h, h * (c === 'header' ? 0.68 : 0.6), h * 0.5)}
      <div style="position:absolute;left:${sx}px;top:${sy}px;width:${sw}px;height:${sh}px;display:grid;place-items:center">${wordmark(mark)}</div>`;
  }
  return page(lang, w, h, '--pad: 0;', `<div style="position:absolute;inset:0">${body}</div>${guides ? guide(c) : ''}`);
}

function iconHtml(): string {
  return `<!doctype html><html><head><style>html,body{margin:0}img{display:block;width:512px;height:512px}</style></head>
    <body><img src="${ICON}" alt=""></body></html>`;
}

async function render(browser: Browser, html: string, w: number, h: number, file: string, transparent = false) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  const pg = await ctx.newPage();
  await pg.setContent(html, { waitUntil: 'networkidle' });
  await pg.evaluate(() => document.fonts.ready);
  await pg.screenshot({ path: file, omitBackground: transparent });
  await ctx.close();
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
}

const only = arg('lang') as Language | undefined;
const langs: Language[] = only === ('all' as string) ? LANGUAGES : [only ?? 'en'];
const listings = new Map(langs.map((lang) => [lang, loadListing(lang)]));
const problems = [...listings].flatMap(([lang, l]) => checkListing(lang, l));
if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
if (process.argv.includes('--check')) {
  console.log(`listing text OK: ${langs.join(', ')}`);
  process.exit(0);
}

const browser = await chromium.launch();
try {
  mkdirSync(OUT, { recursive: true });
  await render(browser, iconHtml(), 512, 512, path.join(OUT, 'play-icon-512.png'));
  for (const [lang, l] of listings) {
    const dir = path.join(OUT, lang);
    for (const frame of Object.keys(FRAME) as Frame[]) {
      const fdir = path.join(dir, FRAME[frame].dir);
      rmSync(fdir, { recursive: true, force: true }); // no frames left over from an older screen list
      mkdirSync(fdir, { recursive: true });
      const screens =
        frame === 'ipad' ? l.screens.filter((s) => !NOT_ON_IPAD.has(s.id)) : frame === 'play' ? l.screens.slice(0, PLAY_MAX) : l.screens;
      for (const [i, s] of screens.entries()) {
        const file = path.join(fdir, `${String(i + 1).padStart(2, '0')}-${s.id}.png`);
        await render(browser, frameHtml(lang, frame, s), FRAME[frame].w, FRAME[frame].h, file);
      }
    }
    const tdir = path.join(dir, PLAY_TABLET.dir);
    rmSync(tdir, { recursive: true, force: true });
    mkdirSync(tdir, { recursive: true });
    for (const [i, s] of l.screens.filter((x) => !NOT_ON_IPAD.has(x.id)).slice(0, PLAY_MAX).entries()) {
      copyFileSync(rawFile(lang, PLAY_TABLET.raw, s.id), path.join(tdir, `${String(i + 1).padStart(2, '0')}-${s.id}.png`));
    }
    await render(browser, featureHtml(lang, l), 1024, 500, path.join(dir, 'play-feature-graphic.png'));
    for (const c of Object.keys(CREATIVE) as Creative[]) {
      const { w, h } = CREATIVE[c];
      await render(browser, creativeHtml(lang, l, c, false), w, h, path.join(dir, `appstore-${c}.png`));
      if (process.argv.includes('--guides')) {
        await render(browser, creativeHtml(lang, l, c, true), w, h, path.join(dir, `appstore-${c}-guides.png`));
      }
    }
    writeFileSync(path.join(dir, 'listing.txt'), listingTxt(lang, l));
    console.log(`${lang}: ${path.relative(root, dir)}`);
  }
} finally {
  await browser.close();
}
