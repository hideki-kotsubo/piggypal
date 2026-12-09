// docs/85 — raw app screenshots for the store listings. Like
// social:screenshots, but on a lived-in month: each language gets a clean
// browser profile, imports demo.mts's month through the real import
// screen (docs/81), sets a few budgets through Categories, then types one
// entry and captures the screens the store frames use.
//
//   npm run store:capture                          every language, phone + iPad, against :3001
//   npm run store:capture -- --lang pt-BR --size phone
//   npm run store:capture -- --url http://localhost:3011
//
// Writes marketing/out/store/raw/<lang>/<size>/<screen>.png (git-ignored).
// Run it on a Mac: the app uses system fonts (Charter, SF), so a Linux run
// renders fallbacks and is only good for checking the flow.
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Page } from 'playwright';
import { DEVICE, settle } from '../social/app.mts';
import { LANGUAGES, type Language } from '../social/languages.mts';
import { BUDGETS, demoRecords, homeCurrency, scaled } from './demo.mts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

// Phone: the App Store 6.9" size, also used (scaled) for Play phone.
// iPad: App Store 13", landscape, also used for Play's tablet
// screenshots. Landscape because the wide layout (docs/80) puts the list
// and its detail side by side there; portrait left most of it empty.
export const SIZES = {
  phone: { width: 440, height: 956, scale: 3 }, // 1320×2868
  ipad: { width: 1376, height: 1032, scale: 2 }, // 2752×2064
} as const;
export type SizeName = keyof typeof SIZES;

// The one entry typed on camera, for the "Understood" shot. It names an
// account, so the panel shows the parser picking it up, not a default.
export const TYPED: Record<Language, string> = {
  en: 'lunch 18.50 credit card',
  'pt-BR': 'almoço 42,90 cartão de crédito',
  es: 'cena 185 tarjeta de crédito',
  fr: 'dîner 18,50 carte de crédito',
};
// The account page shot: the bank account, where pay comes in and rent
// goes out. The starter account's name, so the import reuses it.
const BANK: Record<Language, string> = {
  en: 'Checking',
  'pt-BR': 'Conta corrente',
  es: 'Cuenta corriente',
  fr: 'Compte chèques',
};

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
}

// A starter category's name in the UI language, regional file first
// (fr-CA → fr → en), the same fallback the app uses.
function categoryName(tag: string, id: string): string {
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

const baseUrl = arg('url') ?? 'http://localhost:3001';
const only = arg('lang') as Language | undefined;
const sizeArg = arg('size') as SizeName | undefined;
const langs = only ? [only] : LANGUAGES;
const sizes = sizeArg ? [sizeArg] : (Object.keys(SIZES) as SizeName[]);

const browser = await chromium.launch();
try {
  for (const lang of langs) {
    for (const sizeName of sizes) {
      const size = SIZES[sizeName];
      const wide = sizeName !== 'phone';
      const dir = path.join(root, 'marketing/out/store/raw', lang, sizeName);
      mkdirSync(dir, { recursive: true });
      const ctx = await browser.newContext({
        viewport: { width: size.width, height: size.height },
        deviceScaleFactor: size.scale,
        locale: DEVICE[lang].locale,
        timezoneId: DEVICE[lang].timezoneId,
        colorScheme: 'light',
      });
      await ctx.addInitScript((tag) => localStorage.setItem('flowtab:language', tag), DEVICE[lang].tag);
      const page = await ctx.newPage();
      const shot = (name: string) => page.screenshot({ path: path.join(dir, `${name}.png`) });

      await page.goto(baseUrl);
      await settle(page);
      await importDemo(page, lang, baseUrl);
      await setBudgets(page, lang, baseUrl);

      // The typed entry, shown understood, then saved.
      await page.goto(baseUrl);
      await settle(page);
      const zone = wide ? '.shell-entry' : '.entry-zone-dock';
      const input = page.locator(`${zone} input[type="text"], ${zone} input:not([type])`).first();
      await input.fill(TYPED[lang]);
      await input.press('Enter');
      await page.locator('.parse-confirm').waitFor({ timeout: 5000 });
      await shot('understood');
      await page.locator('.parse-confirm').click();
      await page.waitForTimeout(5500); // the "Added" toast stays 5 s (App.tsx)
      await shot('home');

      for (const [name, route] of [
        ['transactions', '/transactions'],
        ['insights', '/insights'],
        ['accounts', '/accounts'],
        ['categories', '/categories'],
        ['language', '/settings/language'],
      ] as const) {
        await page.goto(new URL(route, baseUrl).href);
        await settle(page);
        if (wide && name === 'transactions') {
          // The list + detail split (docs/80 D313): the newest one open.
          await page.locator('.split-list a[href^="/transactions/"]:not([href$="/duplicates"])').first().click();
          await page.waitForTimeout(800);
        }
        await shot(name);
      }
      await page.goto(new URL('/accounts', baseUrl).href);
      await settle(page);
      // The row whose name is the bank's (a row's kind label can say it too).
      await page.locator('a[href^="/accounts/"]').filter({ hasText: new RegExp(`^\\s*${BANK[lang]}`) }).first().click();
      await page.waitForTimeout(800);
      await shot('account');
      await ctx.close();
      console.log(`${lang} ${sizeName}: ${path.relative(root, dir)}`);
    }
  }
} finally {
  await browser.close();
}
