// The ffmpeg social:videos and store:preview encode with: FFMPEG, then
// ffmpeg on the PATH (MP4), then Playwright's own build (WebM only, for
// checking a flow on a machine without ffmpeg).
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function findFfmpeg(): { bin: string; mp4: boolean } {
  if (process.env.FFMPEG) return { bin: process.env.FFMPEG, mp4: true };
  if (spawnSync('ffmpeg', ['-version']).status === 0) return { bin: 'ffmpeg', mp4: true };
  const cache = process.env.PLAYWRIGHT_BROWSERS_PATH ??
    (process.platform === 'darwin' ? path.join(os.homedir(), 'Library/Caches/ms-playwright') : path.join(os.homedir(), '.cache/ms-playwright'));
  for (const dir of existsSync(cache) ? readdirSync(cache).filter((d) => d.startsWith('ffmpeg-')) : []) {
    for (const name of ['ffmpeg-linux', 'ffmpeg-mac']) {
      const bin = path.join(cache, dir, name);
      if (existsSync(bin)) return { bin, mp4: false };
    }
  }
  throw new Error('No ffmpeg: install it (brew install ffmpeg) or run npx playwright install ffmpeg');
}
