// docs/85 — what store:capture and store:preview share: a browser
// profile per language with the demo month imported (demo.mts, through
// the real import screen) and a few budgets set, plus a stand-in speech
// recognizer so the real listening panel can be shown.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Browser, BrowserContext, Page } from 'playwright';
import { DEVICE, settle } from '../social/app.mts';
import type { Language } from '../social/languages.mts';
import { BUDGETS, demoRecords, homeCurrency, scaled } from './demo.mts';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
}

// The one entry typed on camera, for the "Understood" shot. It names an
// account, so the panel shows the parser picking it up, not a default.
export const TYPED: Record<Language, string> = {
  en: 'lunch 18.50 credit card',
  'pt-BR': 'almoço 42,90 cartão de crédito',
  es: 'cena 185 tarjeta de crédito',
  fr: 'dîner 18,50 carte de crédito',
};
// What the voice entry "hears" (the stand-in recognizer below returns
// it): another category and account than the typed one, and nothing the
// demo month already has today.
export const SPOKEN: Record<Language, string> = {
  en: 'pharmacy 23.40 cash',
  'pt-BR': 'farmácia 38,90 dinheiro',
  es: 'farmacia 260 efectivo',
  fr: 'pharmacie 23,40 espèces',
};
// The account page shot: the bank account, where pay comes in and rent
// goes out. The starter account's name, so the import reuses it.
export const BANK: Record<Language, string> = {
  en: 'Checking',
  'pt-BR': 'Conta corrente',
  es: 'Cuenta corriente',
  fr: 'Compte chèques',
};

// A starter category's name in the UI language, regional file first
// (fr-CA → fr → en), the same fallback the app uses.
export function categoryName(tag: string, id: string): string {
  const chain = [tag, tag.split('-')[0], 'en'];
  for (const t of chain) {
    try {
      const json = JSON.parse(readFileSync(path.join(root, 'app/src/locales', `${t}.json`), 'utf8'));
      const v = json.seedCategory?.[id];
      if (v) return v;
    } catch {
      // no such regional file
    }
  }
  throw new Error(`no label for ${id}`);
}

// The browser's speech recognizer can't hear anything in a headless run,
// so this one stands in for it (speechInput.ts uses the Web Speech API on
// the web): start() keeps "listening" until the script calls
// window.__say(text), which delivers text as the result. Everything after
// that — the transcript, the parser, the preview — is the real app.
// Plain source text, not a function: tsx would wrap a function's inner
// declarations in a `__name` helper the page doesn't have.
const FAKE_SPEECH = `(() => {
  let current = null;
  class StandIn {
    lang = ''; interimResults = false; maxAlternatives = 1;
    onresult = null; onend = null; onerror = null; onaudiostart = null;
    start() { current = this; setTimeout(() => this.onaudiostart?.(), 50); }
    stop() { setTimeout(() => this.onend?.(), 0); }
    abort() { this.onerror?.({ error: 'aborted' }); this.onend?.(); }
  }
  window.SpeechRecognition = StandIn;
  window.webkitSpeechRecognition = StandIn;
  window.__say = (text) => current?.onresult?.({ results: [[{ transcript: text }]] });
})();`;

export const say = (page: Page, text: string) =>
  page.evaluate((t) => (window as unknown as { __say: (t: string) => void }).__say(t), text);

export async function storeContext(
  browser: Browser,
  lang: Language,
  size: { width: number; height: number; scale: number },
): Promise<BrowserContext> {
  const ctx = await browser.newContext({
    viewport: { width: size.width, height: size.height },
    deviceScaleFactor: size.scale,
    locale: DEVICE[lang].locale,
    timezoneId: DEVICE[lang].timezoneId,
    colorScheme: 'light',
  });
  await ctx.addInitScript((tag) => localStorage.setItem('flowtab:language', tag), DEVICE[lang].tag);
  await ctx.addInitScript({ content: FAKE_SPEECH });
  return ctx;
}

async function importDemo(page: Page, lang: Language, baseUrl: string) {
  await page.goto(new URL('/settings/import', baseUrl).href);
  await settle(page);
  await page.locator('input[type="file"]').setInputFiles({
    name: 'demo-month.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(demoRecords(lang))),
  });
  await page.locator('.import-actions .save-btn').click(); // mapping → review
  await page.locator('.import-actions .save-btn').click(); // import
  await page.locator('.import-title').waitFor({ timeout: 15000 });
}

async function setBudgets(page: Page, lang: Language, baseUrl: string) {
  const currency = homeCurrency(lang);
  for (const b of BUDGETS) {
    await page.goto(new URL('/categories', baseUrl).href);
    await settle(page);
    const name = categoryName(DEVICE[lang].tag, b.id);
    const exact = new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
    await page.locator('.category-name').filter({ hasText: exact }).first().click();
    const section = page.locator('.goal-section');
    await section.locator(':scope > .text-link').click();
    const fields = section.locator('.goal-fields');
    if ((await fields.locator('.pill-tap').innerText()).trim().slice(0, 3) !== currency) {
      await fields.locator('.pill-tap').click();
      await fields.locator('.chip', { hasText: currency }).click();
    }
    await fields.locator('input').fill(String(scaled(lang, b.base)));
    await fields.locator('.save-btn').click();
    await page.waitForTimeout(300);
  }
}

// A fresh install with the demo month in it, left on Home.
export async function livedIn(page: Page, lang: Language, baseUrl: string) {
  await page.goto(baseUrl);
  await settle(page);
  await importDemo(page, lang, baseUrl);
  await setBudgets(page, lang, baseUrl);
  await page.goto(baseUrl);
  await settle(page);
}

// The entry field and mic of whichever entry zone this width shows:
// the docked one on phones, the top bar on wide screens (docs/80 D312).
export function entryZone(page: Page, wide: boolean) {
  const zone = page.locator(wide ? '.shell-entry' : '.entry-zone-dock');
  return {
    input: zone.locator('input[type="text"], input:not([type])').first(),
    mic: zone.locator('.mic-btn:not(.unavailable)').first(),
  };
}
