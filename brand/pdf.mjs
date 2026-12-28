// Prints brand/manual.html to PDF. Pass a folder to also save each page as an image.
import { chromium } from '@playwright/test';

const url = new URL('manual.html', import.meta.url);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
await page.goto(url.href);
await page.evaluate(() => document.fonts.ready);
const overflow = await page.$$eval('.page', (pages) =>
  pages.flatMap((each, i) => (each.scrollHeight > 901 || each.scrollWidth > 1601 ? [i + 1] : [])),
);
if (overflow.length) console.log(`Content is cut on pages: ${overflow}`);
const folder = process.argv[2];
for (const [i, each] of (await page.$$('.page')).entries()) {
  if (folder) await each.screenshot({ path: `${folder}/p${String(i + 1).padStart(2, '0')}.png` });
}
await page.pdf({
  path: new URL('OpenParty-manual-de-marca.pdf', import.meta.url).pathname,
  width: '1600px',
  height: '900px',
  printBackground: true,
});
await browser.close();
