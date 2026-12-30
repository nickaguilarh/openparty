import { expect, expectInSync, test } from './fixtures.ts';

test('someone who joins late starts at the right place', async ({ web, person }) => {
  const [ana, ben] = await Promise.all([person('Ana'), person('Ben')]);
  await ana.openVideo(`${web.url}/watch`);
  await ana.host();
  await ana.control(500);
  await ana.control('play');
  await ana.video.waitForTimeout(2000);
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
  await expect(ben.party.locator('#people li:not(.empty)')).toHaveCount(2);
  await cat.join(invite);
  await expect(cat.party.locator('#people li:not(.empty)')).toHaveCount(3);
  await Promise.all([ben.openSharedVideo(), cat.openSharedVideo()]);
  await ana.control('play');
  await expectInSync(ben, cat, false);

  await ana.close();
  await expect(ben.party.locator('body')).toHaveAttribute('data-host', 'true', { timeout: 30_000 });
  await expect(cat.party.locator('#people li:not(.empty)')).toHaveCount(2);
  await cat.control(200);
  await expectInSync(ben, cat, false, 200);
});

test('the first one back hosts when everyone had left', async ({ web, person }) => {
  test.setTimeout(120_000);
  const [ana, ben] = await Promise.all([person('Ana'), person('Ben')]);
  await ana.openVideo(`${web.url}/watch`);
  await ana.host();
  const invite = await ana.invite();
  await ben.join(invite);
  await expect(ana.party.locator('#people li:not(.empty)')).toHaveCount(2);
  await ana.leave();
  await ben.leave();

  await ben.join(invite);
  await expect(ben.party.locator('body')).toHaveAttribute('data-host', 'true', { timeout: 30_000 });
  await expect(ben.party.locator('#status')).toHaveText('Choose something to watch');
  expect(await ben.invite()).toBe(invite);

  // The popup shares the tab where it is opened, and the party moves there.
  const lobby = ben.video;
  await ben.openVideo(`${web.url}/watch`);
  await ben.pressLast(await ben.openPopup(), 'Share the video on localhost');
  await ben.waitForParty();
  await expect.poll(() => lobby.frames().length).toBe(1);
  await ben.control(300);

  await ana.join(invite);
  await expect(ana.party.locator('#people li:not(.empty)')).toHaveCount(2);
  await expect(ana.party.locator('body')).toHaveAttribute('data-host', 'false');
  // Ana kept her tab, which already shows the party's video.
  await expectInSync(ana, ben, true, 300);
  await ana.control('play');
  await expectInSync(ana, ben, false, 300);
});

test('host-only control and removing someone', async ({ web, person }) => {
  const [ana, ben, cat] = await Promise.all([person('Ana'), person('Ben'), person('Cat')]);
  await ana.openVideo(`${web.url}/watch`);
  await ana.host();
  const oldInvite = await ana.invite();
  await Promise.all([ben.join(oldInvite), cat.join(oldInvite)]);
  await expect(ana.party.locator('#people li:not(.empty)')).toHaveCount(3);
  await Promise.all([ben.openSharedVideo(), cat.openSharedVideo()]);

  await ana.openSettings('Party');
  await ana.party.getByLabel(/Only the host/).check();
  await ana.video.keyboard.press('Escape');
  await ana.control('play');
  await expectInSync(ana, ben, false);
  await ben.control('pause');
  await expectInSync(ana, ben, false);

  await ana.party.getByRole('button', { name: /^Ben,/ }).click();
  await ana.party.getByRole('button', { name: 'Remove Ben' }).click();
  await expect(ana.party.locator('#person')).toContainText('Remove Ben from the party?');
  await ana.party.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(ben.party.locator('#ended')).toContainText('removed you');
  // Everyone else moves to a new private room, and the old invite stops working.
  await expect(ana.party.locator('#people li:not(.empty)')).toHaveCount(2);
  await expect(cat.party.locator('#people li:not(.empty)')).toHaveCount(2);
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
  // Read from the page around it: Playwright sometimes cannot enter a frame of a tab that
  // the extension opened, even though the frame and its video work.
  const time = (who: typeof ana, seekTo?: number) =>
    who.video.evaluate((seekTo) => {
      const video = document.querySelector('iframe')?.contentDocument?.querySelector('video');
      if (video && seekTo !== undefined) video.currentTime = seekTo;
      return video?.currentTime;
    }, seekTo);
  await time(ana, 90);
  await expect.poll(() => time(ben)).toBeGreaterThan(89);
});
