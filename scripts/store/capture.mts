// docs/85 — raw app screenshots for the store listings. Like
// social:screenshots, but on a lived-in month: each language gets a clean
// browser profile, imports demo.mts's month through the real import
// screen (docs/81), sets a few budgets through Categories, then types one
// entry and captures the screens the store frames use.
//
//   npm run store:capture                          English, phone + iPad + Play tablet, against :3001
//   npm run store:capture -- --lang all            every language
//   npm run store:capture -- --lang pt-BR --size phone
//   npm run store:capture -- --url http://localhost:3011
//
// Writes marketing/out/store/raw/<lang>/<size>/<screen>.png (git-ignored).
// Run it on a Mac: the app uses system fonts (Charter, SF), so a Linux run
// renders fallbacks and is only good for checking the flow.
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { settle } from '../social/app.mts';
import { LANGUAGES, type Language } from '../social/languages.mts';
import { arg, BANK, entryZone, livedIn, root, say, SPOKEN, storeContext, TYPED } from './setup.mts';

// Phone: the App Store 6.9" size, also used (scaled) for Play phone.
// iPad: App Store 13", landscape, because the wide layout (docs/80) puts
// the list and its detail side by side there; portrait left most of it
// empty. Tablet: Play's tablet screenshots, used as they are.
export const SIZES = {
  phone: { width: 440, height: 956, scale: 3 }, // 1320×2868
  ipad: { width: 1376, height: 1032, scale: 2 }, // 2752×2064
  // Play tablet: 16:9 landscape, which Play asks of large-screen shots.
  tablet: { width: 1280, height: 720, scale: 2 }, // 2560×1440
} as const;
export type SizeName = keyof typeof SIZES;

const baseUrl = arg('url') ?? 'http://localhost:3001';
const only = arg('lang') as Language | undefined;
const sizeArg = arg('size') as SizeName | undefined;
const langs: Language[] = only === ('all' as string) ? LANGUAGES : [only ?? 'en'];
const sizes = sizeArg ? [sizeArg] : (Object.keys(SIZES) as SizeName[]);

const browser = await chromium.launch();
try {
  for (const lang of langs) {
    for (const sizeName of sizes) {
      const size = SIZES[sizeName];
      const wide = sizeName !== 'phone';
      const dir = path.join(root, 'marketing/out/store/raw', lang, sizeName);
      mkdirSync(dir, { recursive: true });
      const ctx = await storeContext(browser, lang, size);
      const page = await ctx.newPage();
      const shot = (name: string) => page.screenshot({ path: path.join(dir, `${name}.png`) });

      await livedIn(page, lang, baseUrl);
      const entry = entryZone(page, wide);

      // Voice: the listening panel, then what it "heard", saved.
      await entry.mic.click();
      await page.locator('.listening-panel').waitFor({ timeout: 5000 });
      await page.waitForTimeout(1200); // the mic's pulse and ring settle in
      await shot('listening');
      await say(page, SPOKEN[lang]);
      await page.locator('.parse-confirm').waitFor({ timeout: 5000 });
      await page.locator('.parse-confirm').click();
      // Its "Added" toast (5 s, App.tsx) gone before the next shot.
      await page.locator('.toast').waitFor({ state: 'hidden', timeout: 8000 });

      // The typed entry, shown understood, then saved.
      await entry.input.fill(TYPED[lang]);
      await entry.input.press('Enter');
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
