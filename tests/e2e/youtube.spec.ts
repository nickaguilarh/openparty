import { expect, expectInSync, test } from './fixtures.ts';

/** Uses the real site, signed out, with a Creative Commons film. */
test('real YouTube @public', async ({ person }) => {
  test.setTimeout(90_000);
  const [ana, ben] = await Promise.all([person('Test 1'), person('Test 2')]);
  await ana.openVideo('https://www.youtube.com/watch?v=aqz-KE-bpKQ');
  await ana.host();
  await ben.join(await ana.invite());
  await ben.openSharedVideo();
  await ana.control('play');
  await ana.video.waitForTimeout(4000);
  await ana.video.screenshot({ path: '/tmp/op-yt.png' });
  console.log(
    await ana.video.evaluate(() =>
      [...document.querySelectorAll('video')].map((v) => [
        v.readyState,
        v.getBoundingClientRect().width,
        v.paused,
        v.error?.message,
      ]),
    ),
  );
  // Ads, if any, make everyone wait and then continue.
  await expect(ana.party.locator('#status')).toHaveText('Playing together', { timeout: 12_000 });
  await expectInSync(ana, ben, false);
  await ben.control(120);
  await expectInSync(ana, ben, false, 120);
  await ana.control('pause');
  await expectInSync(ana, ben, true, 120);
});
