import { spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import {
  cpSync,
  existsSync,
  globSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { chromium } from '@playwright/test';
import { FILES, VIDEO_SECONDS } from './files.ts';

/**
 * Prepares a test copy of the extension that already has access to the tested sites, because
 * automated browsers cannot answer permission prompts, and a long test video.
 */
export default async function setup() {
  process.env.TEST_EXTENSION = FILES.extension;
  mkdirSync(FILES.root, { recursive: true });
  cpSync(FILES.build, FILES.extension, { recursive: true });
  const path = `${FILES.extension}/manifest.json`;
  const manifest = JSON.parse(readFileSync(path, 'utf8'));
  const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  manifest.key = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  manifest.host_permissions = [
    'http://localhost/*',
    'https://www.youtube.com/*',
    'https://www.netflix.com/*',
    'https://www.disneyplus.com/*',
    'https://www.primevideo.com/*',
    'https://www.crunchyroll.com/*',
    'https://static.crunchyroll.com/*',
  ];
  writeFileSync(path, JSON.stringify(manifest));

  // Another copy where two browsers never find a route: only TURN is allowed, and there is none.
  // Playwright cannot reach the party's hidden page before its own code runs.
  cpSync(FILES.extension, FILES.blocked, { recursive: true });
  writeFileSync(
    `${FILES.blocked}/blocked.js`,
    `const Real = RTCPeerConnection;
     window.RTCPeerConnection = class extends Real {
       constructor(configuration) { super({ ...configuration, iceTransportPolicy: 'relay' }); }
     };`,
  );
  const hidden = `${FILES.blocked}/offscreen.html`;
  const html = readFileSync(hidden, 'utf8');
  writeFileSync(hidden, html.replace('<script', '<script src="/blocked.js"></script><script'));

  const cleanUp = () => {
    for (const copy of [FILES.extension, FILES.blocked]) {
      rmSync(copy, { recursive: true, force: true });
    }
  };
  if (existsSync(FILES.video)) return cleanUp;
  const browser = await chromium.launch({ channel: 'chromium' });
  const page = await browser.newPage({ viewport: { width: 320, height: 180 } });
  await page.setContent('<body style="background:linear-gradient(#846,#248)">');
  const frame = await page.screenshot({ type: 'jpeg' });
  await browser.close();
  // Playwright downloads its own ffmpeg next to the browsers.
  const [browsers] = chromium.executablePath().split(/[\\/]chromium/);
  const [ffmpeg] = globSync(`${browsers}/ffmpeg-*/ffmpeg-*`);
  if (!ffmpeg) throw new Error('Run `npx playwright install chromium` first.');
  const input = Buffer.concat(Array.from({ length: VIDEO_SECONDS * 2 }, () => frame));
  const result = spawnSync(
    ffmpeg,
    // biome-ignore format: one line per meaning
    ['-y', '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', '2', '-i', 'pipe:0',
     '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuv420p', '-cpu-used', '8', '-g', '10', '-b:v', '50k', '-deadline', 'realtime', FILES.video],
    { input },
  );
  if (result.status !== 0) throw new Error(result.stderr.toString());
  return cleanUp;
}
