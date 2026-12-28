import { expect, expectInSync, test } from './fixtures.ts';

test('someone who joins late starts at the right place', async ({ web, person }) => {
  const [ana, ben] = await Promise.all([person('Ana'), person('Ben')]);
  await ana.openVideo(`${web.url}/watch`);
  await ana.host();
  await ana.control(500);
  await ana.control('play');
  await ana.party.waitForTimeout(2000);
  await ben.join(await ana.invite());
  await ben.openSharedVideo();
  await expectInSync(ana, ben, false, 500);
});

test('a guest takes over when the host disappears', async ({ web, person }) => {
  const [ana, ben, cat] = await Promise.all([person('Ana'), person('Ben'), person('Cat')]);
  await ana.openVideo(`${web.url}/watch`);
  await ana.host();
  const invite = await ana.invite();
  await ben.join(invite);
  await expect(ben.party.locator('#people li')).toHaveCount(2);
  await cat.join(invite);
  await expect(cat.party.locator('#people li')).toHaveCount(3);
  await Promise.all([ben.openSharedVideo(), cat.openSharedVideo()]);
  await ana.control('play');
  await expectInSync(ben, cat, false);

  await ana.close();
  await expect(ben.party.locator('body')).toHaveAttribute('data-host', 'true', { timeout: 30_000 });
  await expect(cat.party.locator('#people li')).toHaveCount(2);
  await cat.control(200);
  await expectInSync(ben, cat, false, 200);
});

test('host-only control and removing someone', async ({ web, person }) => {
  const [ana, ben, cat] = await Promise.all([person('Ana'), person('Ben'), person('Cat')]);
  await ana.openVideo(`${web.url}/watch`);
  await ana.host();
  const oldInvite = await ana.invite();
  await Promise.all([ben.join(oldInvite), cat.join(oldInvite)]);
  await expect(ana.party.locator('#people li')).toHaveCount(3);
  await Promise.all([ben.openSharedVideo(), cat.openSharedVideo()]);

  await ana.party.getByText('Settings', { exact: true }).click();
  await ana.party.getByLabel(/Only the host/).check();
  await ana.control('play');
  await expectInSync(ana, ben, false);
  await ben.control('pause');
  await expectInSync(ana, ben, false);

  await ana.party.getByRole('button', { name: 'Remove Ben' }).click();
  await expect(ben.party.locator('#notice')).toContainText('removed you');
  // Everyone else moves to a new private room, and the old invite stops working.
  await expect(ana.party.locator('#people li')).toHaveCount(2);
  await expect(cat.party.locator('#people li')).toHaveCount(2);
  await expect.poll(() => ana.invite()).not.toBe(oldInvite);
  await ana.control(100);
  await expectInSync(ana, cat, false, 100);
});

test('works with a player inside a frame', async ({ web, person }) => {
  const [ana, ben] = await Promise.all([person('Ana'), person('Ben')]);
  await ana.openVideo(`${web.url}/framed`);
  await ana.host();
  await ben.join(await ana.invite());
  await ben.openSharedVideo();
  const time = (who: typeof ana) =>
    who.video
      .frameLocator('iframe[src*="inner"]')
      .locator('video')
      .evaluate((video: HTMLVideoElement) => video.currentTime);
  await ana.video
    .frameLocator('iframe[src*="inner"]')
    .locator('video')
    .evaluate((video: HTMLVideoElement) => {
      video.currentTime = 90;
    });
  await expect.poll(() => time(ben)).toBeGreaterThan(89);
});
