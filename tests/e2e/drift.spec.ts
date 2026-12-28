import { driftMs, expect, expectInSync, test } from './fixtures.ts';

const MINUTES = 10;

test('stays within 500 ms for ten minutes @long', async ({ web, person }) => {
  test.setTimeout((MINUTES + 2) * 60_000);
  const [ana, ben] = await Promise.all([person('Ana'), person('Ben')]);
  await ana.openVideo(`${web.url}/watch`);
  await ana.host();
  await ben.join(await ana.invite());
  await ben.openSharedVideo();
  await ana.control('play');
  await expectInSync(ana, ben, false);
  const samples: number[] = [];
  const end = Date.now() + MINUTES * 60_000;
  while (Date.now() < end) {
    samples.push(await driftMs(ana, ben));
    await ana.party.waitForTimeout(1000);
  }
  samples.sort((a, b) => a - b);
  const at = (part: number) => Math.round(samples[Math.floor(samples.length * part)] ?? 0);
  console.log(
    `drift over ${MINUTES} min, ${samples.length} samples: median ${at(0.5)} ms, ` +
      `95% ${at(0.95)} ms, worst ${Math.round(samples.at(-1) ?? 0)} ms`,
  );
  expect(samples.at(-1)).toBeLessThan(500);
});
