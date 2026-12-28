// Creates the PNG icons from assets/icon.svg. Run with `npm run icons`.
import { readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const root = new URL('../', import.meta.url);
const svg = readFileSync(new URL('assets/icon.svg', root)).toString('base64');
const browser = await chromium.launch();
for (const size of [16, 32, 48, 128]) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(
    `<body style="margin:0"><img src="data:image/svg+xml;base64,${svg}" width="${size}" style="display:block">`,
  );
  await page.screenshot({
    path: new URL(`apps/extension/public/icon/${size}.png`, root).pathname,
    omitBackground: true,
  });
}
await browser.close();
