import { expect, expectInSync, test } from './fixtures.ts';

/**
 * Uses the real site, signed out, with a Creative Commons film. It jumps only a few seconds,
 * because YouTube does not load the rest of a video in automated browsers, with or without
 * OpenParty. Long jumps are in docs/MANUAL_TESTS.md.
 */
test('real YouTube @public', async ({ person }) => {
  test.setTimeout(90_000);
  const [ana, ben] = await Promise.all([person('Test 1'), person('Test 2')]);
  await ana.openVideo('https://www.youtube.com/watch?v=aqz-KE-bpKQ');
  await ana.host();
  await ben.join(await ana.invite());
  await ben.openSharedVideo();
  await ana.control('play');
  await expect(ana.party.locator('#status')).toHaveText('Watching together', { timeout: 30_000 });
  await expectInSync(ana, ben, false);
  await ben.control(12);
  await expectInSync(ana, ben, false, 12);
  await ana.control('pause');
  await expectInSync(ana, ben, true, 12);
});
