// docs/85 — App Store app previews: one ~25 s video per language and
// device, recorded from the real app on the demo month (setup.mts). Type
// an entry, say one (the real listening panel; setup.mts stands in for the
// speech recognizer), then Insights and an account.
//
//   npm run store:preview                          English, iPhone + iPad, against :3001
//   npm run store:preview -- --lang all            every language
//   npm run store:preview -- --lang fr --device iphone
//
// Writes marketing/out/store/<lang>/app-preview-<device>.mp4 (git-ignored):
// iPhone 886×1920 (Apple's size for 6.9"/6.7"/6.5"), iPad 1600×1200
// landscape (13"), 30 fps H.264 with a silent stereo AAC track. Apple's
// rules (developer.apple.com/app-store/app-previews): 15–30 s, only
// footage of the app itself (no device frame, no hands, no end card),
// text overlays allowed. The captions here are the screenshot headlines
// from marketing/store/<lang>.md, so they're translated in one place.
//
// MP4 needs ffmpeg on the PATH (`brew install ffmpeg`); without it this
// writes a WebM with Playwright's own ffmpeg, only for checking the flow.
// Run it on a Mac, like store:capture: the app uses system fonts.
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { LANGUAGES, type Language } from '../social/languages.mts';
import { findFfmpeg } from '../social/ffmpeg.mts';
import { arg, BANK, entryZone, livedIn, root, say, SPOKEN, storeContext, TYPED } from './setup.mts';

const FPS = 30;
const DEVICES = {
  // Viewport × scale = Apple's accepted preview size exactly.
  iphone: { width: 443, height: 960, scale: 2, wide: false }, // 886×1920
  ipad: { width: 1200, height: 900, scale: 4 / 3, wide: true }, // 1600×1200
} as const;
type DeviceName = keyof typeof DEVICES;
const LENGTH = { min: 15, max: 30 }; // seconds, Apple's limits

// The screenshot captions, by screen id (marketing/store/<lang>.md).
function captions(lang: Language): Record<string, string> {
  const text = readFileSync(path.join(root, 'marketing/store', `${lang}.md`), 'utf8');
  const section = text.split(/^## screens$/m)[1] ?? '';
  return Object.fromEntries(
    section.split('\n').filter((l) => l.includes('|')).map((l) => {
      const [id, headline] = l.split('|').map((s) => s.trim());
      return [id, headline];
    }),
  );
}

// ---- on-screen helpers ----

// A caption pill over the app for the first part of a scene, then gone:
// over the top on phones (the entry dock is at the bottom), over the
// bottom on wide screens (the entry bar is at the top), clear of the
// "Added" toast.
async function caption(page: Page, text: string, wide: boolean, ms = 2600) {
  await page.evaluate(({ text, wide, ms }) => {
    document.getElementById('preview-caption')?.remove();
    const el = document.createElement('div');
    el.id = 'preview-caption';
    el.textContent = text;
    el.style.cssText = `position:fixed;left:50%;${wide ? 'bottom:120px' : 'top:18px'};transform:translateX(-50%) translateY(${wide ? '12px' : '-12px'});
      z-index:100000;pointer-events:none;max-width:88%;padding:${wide ? '18px 34px' : '14px 24px'};border-radius:999px;
      background:#125251;color:#fff;font:700 ${wide ? 34 : 24}px/1.2 system-ui,-apple-system,'Segoe UI',sans-serif;
      letter-spacing:-.01em;text-align:center;box-shadow:0 10px 30px rgba(15,26,23,.25);opacity:0;transition:opacity .35s,transform .35s`;
    document.body.appendChild(el);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      el.style.opacity = '1';
      el.style.transform = 'translateX(-50%) translateY(0)';
    }));
    setTimeout(() => { el.style.opacity = '0'; }, ms);
    setTimeout(() => el.remove(), ms + 400);
  }, { text, wide, ms });
}

// Apple allows touch indicators, not hands: a ripple where the tap lands.
async function tap(page: Page, selectorOrLocator: string | ReturnType<Page['locator']>) {
  const target = typeof selectorOrLocator === 'string' ? page.locator(selectorOrLocator).first() : selectorOrLocator;
  const box = await target.boundingBox();
  if (box) {
    await page.evaluate(({ x, y }) => {
      const dot = document.createElement('div');
      dot.style.cssText = `position:fixed;left:${x - 22}px;top:${y - 22}px;width:44px;height:44px;border-radius:50%;
        background:rgba(15,26,23,.22);pointer-events:none;z-index:99999;transition:transform .45s,opacity .45s`;
      document.body.appendChild(dot);
      requestAnimationFrame(() => requestAnimationFrame(() => { dot.style.transform = 'scale(1.6)'; dot.style.opacity = '0'; }));
      setTimeout(() => dot.remove(), 600);
    }, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
    await page.waitForTimeout(150);
  }
  await target.click();
}

// Screens with no link on the current one (Accounts from Insights on a
// phone, where it lives under Settings): a client-side route change, so
// there's no reload flash. React Router follows popstate.
async function route(page: Page, to: string) {
  await page.evaluate((to) => {
    history.pushState({}, '', to);
    dispatchEvent(new PopStateEvent('popstate'));
  }, to);
  await page.waitForTimeout(250);
}

async function scroll(page: Page, by: number, steps = 24) {
  const vp = page.viewportSize()!;
  await page.mouse.move(vp.width / 2, vp.height / 2);
  for (let i = 0; i < steps; i++) {
    await page.mouse.wheel(0, by / steps);
    await page.waitForTimeout(40);
  }
}

// ---- the script ----

async function play(page: Page, lang: Language, wide: boolean, mark: (scene: string) => void) {
  const cap = captions(lang);
  const entry = entryZone(page, wide);

  mark('type');
  await caption(page, cap.understood, wide);
  await page.waitForTimeout(900);
  await tap(page, entry.input);
  await entry.input.pressSequentially(TYPED[lang], { delay: 85 });
  await page.waitForTimeout(400);
  await entry.input.press('Enter');
  await page.locator('.parse-confirm').waitFor({ timeout: 5000 });
  mark('understood');
  await page.waitForTimeout(2200);
  await tap(page, '.parse-confirm');
  await page.waitForTimeout(1100);

  mark('say');
  await caption(page, cap.listening, wide);
  await page.waitForTimeout(500);
  await tap(page, entry.mic);
  await page.locator('.listening-panel').waitFor({ timeout: 5000 });
  await page.waitForTimeout(2400);
  await say(page, SPOKEN[lang]);
  await page.locator('.parse-confirm').waitFor({ timeout: 5000 });
  await page.waitForTimeout(2000);
  await tap(page, '.parse-confirm');
  await page.waitForTimeout(1200);

  mark('insights');
  await tap(page, 'a[href="/insights"]');
  await caption(page, cap.insights, wide);
  await page.waitForTimeout(1800);
  await scroll(page, wide ? 500 : 700);
  await page.waitForTimeout(1800);

  mark('accounts');
  const rail = page.locator('a[href="/accounts"]');
  if (await rail.first().isVisible()) await tap(page, rail.first());
  else await route(page, '/accounts');
  await caption(page, cap.accounts, wide);
  await page.waitForTimeout(2000);
  await tap(page, page.locator('a[href^="/accounts/"]').filter({ hasText: new RegExp(`^\\s*${BANK[lang]}`) }).first());
  await page.waitForTimeout(2600);
}

interface Frame { t: number; jpeg: string }

async function record(browser: Browser, lang: Language, device: DeviceName) {
  const size = DEVICES[device];
  const ctx = await storeContext(browser, lang, size);
  const page = await ctx.newPage();
  await livedIn(page, lang, baseUrl);
  await page.waitForTimeout(800);

  const frames: Frame[] = [];
  const W = Math.round(size.width * size.scale);
  const H = Math.round(size.height * size.scale);
  const scenes: [string, number][] = [];
  let start = 0;
  let end = 0;
  try {
    const cdp = await ctx.newCDPSession(page);
    // Each frame is timed by Node's clock when it arrives, the same clock
    // as start and end. Chrome's own frame timestamp can disagree with it
    // (a fr iPad run on the Mac came out at 925 s), and mixing the two
    // stretches or squashes the whole video.
    cdp.on('Page.screencastFrame', (e) => {
      frames.push({ t: Date.now() / 1000, jpeg: e.data });
      cdp.send('Page.screencastFrameAck', { sessionId: e.sessionId }).catch(() => {});
    });
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: W, maxHeight: H });
    start = Date.now() / 1000;
    await play(page, lang, size.wide, (scene) => scenes.push([scene, Date.now() / 1000 - start]));
    end = Date.now() / 1000;
    await cdp.send('Page.stopScreencast');
  } finally {
    // Also when play() fails: a context left open keeps recording and
    // slows down the retry.
    await ctx.close();
  }
  if (!frames.length) throw new Error(`${lang} ${device}: the screencast sent no frames`);
  // A still screen sends nothing: the first frame stands in from 0 and the
  // last one holds to the end.
  const all = [...frames.map((f) => ({ t: Math.max(0, f.t - start), jpeg: f.jpeg })), { t: end - start, jpeg: frames[frames.length - 1].jpeg }];
  return { frames: all, scenes, W, H };
}

async function encode(frames: Frame[], W: number, H: number, file: string, mp4: boolean, bin: string) {
  const video = mp4
    ? // Apple: H.264 up to High Profile Level 4.0, 10–12 Mbps, ≤30 fps. The
      // silent audio track isn't required, but uploads without one have
      // been refused before; it costs nothing.
      ['-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000',
        '-map', '0:v', '-map', '1:a', '-shortest',
        '-c:v', 'libx264', '-profile:v', 'high', '-level:v', '4.0', '-pix_fmt', 'yuv420p',
        '-b:v', '11M', '-maxrate', '12M', '-bufsize', '24M', '-r', String(FPS),
        '-c:a', 'aac', '-b:a', '256k', '-ar', '48000', '-ac', '2', '-movflags', '+faststart']
    : ['-c:v', 'vp8', '-b:v', '6M', '-crf', '4', '-qmin', '0', '-qmax', '40'];
  const proc = spawn(bin, ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', 'pipe:0',
    ...video, '-vf', `scale=${W}:${H}`, file], { stdio: ['pipe', 'inherit', 'inherit'] });
  const done = new Promise<void>((resolve, reject) =>
    proc.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}`)))));
  const total = Math.ceil(frames[frames.length - 1].t * FPS);
  let k = 0;
  for (let i = 0; i < total; i++) {
    while (k + 1 < frames.length && frames[k + 1].t <= i / FPS) k++;
    if (!proc.stdin.write(Buffer.from(frames[k].jpeg, 'base64'))) await new Promise((r) => proc.stdin.once('drain', r));
  }
  proc.stdin.end();
  await done;
}

const baseUrl = arg('url') ?? 'http://localhost:3001';
const only = arg('lang') as Language | undefined;
const deviceArg = arg('device') as DeviceName | undefined;
const ff = findFfmpeg();
if (!ff.mp4) console.warn("No ffmpeg on the PATH: writing WebM with Playwright's ffmpeg (for checking only). brew install ffmpeg for the MP4 Apple takes.");

const browser = await chromium.launch();
try {
  for (const lang of only === ('all' as string) ? LANGUAGES : [only ?? 'en']) {
    for (const device of deviceArg ? [deviceArg] : (Object.keys(DEVICES) as DeviceName[])) {
      // One retry: a busy dev server sometimes misses a step (the import
      // screen not ready in time), and a fresh profile then goes through.
      const take = await record(browser, lang, device).catch((err) => {
        console.warn(`${lang} ${device}: ${String(err).split('\n')[0]}; retrying once`);
        return record(browser, lang, device);
      });
      const { frames, scenes, W, H } = take;
      const seconds = frames[frames.length - 1].t;
      if (seconds < LENGTH.min || seconds > LENGTH.max) throw new Error(`${lang} ${device}: ${seconds.toFixed(1)} s, Apple takes ${LENGTH.min}–${LENGTH.max} s`);
      const dir = path.join(root, 'marketing/out/store', lang);
      mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `app-preview-${device}.${ff.mp4 ? 'mp4' : 'webm'}`);
      await encode(frames, W, H, file, ff.mp4, ff.bin);
      // The scene times help pick the poster frame in App Store Connect.
      const marks = scenes.map(([s, t]) => `${s} ${t.toFixed(1)}s`).join(', ');
      console.log(`${lang} ${device}: ${path.relative(root, file)} (${seconds.toFixed(1)} s; ${marks})`);
    }
  }
} finally {
  await browser.close();
}
