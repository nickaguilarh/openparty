import type { Frame } from '@playwright/test';
import { expect, expectInSync, type Person, test } from './fixtures.ts';

type Session = { invite?: string; state: string; startedMs: number } | undefined;

const session = (person: Person) =>
  person.inside(
    async () => (await chrome.storage.session.get('party')).party as Session,
    undefined,
  );
const everyone = (party: Frame) => party.locator('#people li:not(.empty)');
const playingCameras = (person: Person) =>
  person.party.evaluate(
    () =>
      [...document.querySelectorAll<HTMLVideoElement>('#people video')].filter(
        (video) => video.srcObject && video.videoWidth > 0 && video.currentTime > 0,
      ).length,
  );
/** Whether the hidden page still holds a microphone or a camera. */
const capturing = (person: Person) =>
  person.inside(() => {
    type Hidden = { openParty?: { capturing: boolean } };
    const views = chrome.extension.getViews() as unknown as Hidden[];
    return views.some((view) => view.openParty?.capturing);
  }, undefined);

async function both(web: { url: string }, ana: Person, ben: Person): Promise<string> {
  await ana.openVideo(`${web.url}/watch`);
  await ana.host();
  const invite = await ana.invite();
  await ben.join(invite);
  await ben.openSharedVideo();
  await expect(everyone(ana.party)).toHaveCount(2);
  return invite;
}

for (const way of ['directly', 'through a local connection'] as const) {
  test(`loading the page again keeps the party and the call, ${way}`, async ({ web, person }) => {
    const [ana, ben] = await Promise.all([person('Ana'), person('Ben')]);
    if (way !== 'directly') {
      // Safari does not let the chat reach the party's page, so streams cross over WebRTC.
      for (const { context } of [ana, ben]) {
        await context.addInitScript(() => {
          if (location.pathname === '/sidebar.html') chrome.extension.getViews = () => [];
        });
      }
    }
    await both(web, ana, ben);
    await Promise.all([ana, ben].map((each) => each.party.locator('#camera').click()));
    for (const each of [ana, ben]) await expect.poll(() => playingCameras(each)).toBe(2);
    const { startedMs } = (await session(ana)) ?? {};

    // Ben must not see Ana leave, not even for a moment.
    await ben.party.evaluate(() => {
      const list = document.querySelector('#people') as HTMLElement;
      const people = () => list.querySelectorAll('li:not(.empty)').length;
      let fewest = people();
      new MutationObserver(() => {
        fewest = Math.min(fewest, people());
        document.body.dataset.fewest = String(fewest);
      }).observe(list, { childList: true });
      document.body.dataset.fewest = String(fewest);
    });
    await ana.video.reload();
    await ana.waitForParty();
    for (const each of [ana, ben]) await expect.poll(() => playingCameras(each)).toBe(2);
    await expect(ben.party.locator('body')).toHaveAttribute('data-fewest', '2');
    expect((await session(ana))?.startedMs).toBe(startedMs);
    await ana.control('play');
    await expectInSync(ana, ben, false);
    // Past the time a call may go on without a chat on the page.
    await ana.video.waitForTimeout(21_000);
    expect(await playingCameras(ben)).toBe(2);

    await ana.party.locator('#call-leave').click();
    await expect.poll(() => playingCameras(ben)).toBe(1);
    await expect.poll(() => capturing(ana)).toBe(false);
  });
}

test('closing the tab stops the camera at once, and later leaves', async ({ web, person }) => {
  test.setTimeout(90_000);
  const [ana, ben] = await Promise.all([person('Ana'), person('Ben')]);
  const invite = await both(web, ana, ben);
  await ben.party.locator('#mic').click();
  await ana.party.locator('#camera').click();
  await expect.poll(() => playingCameras(ben)).toBe(1);
  expect(await capturing(ana)).toBe(true);

  await ana.video.close();
  await expect.poll(() => capturing(ana), { timeout: 1500 }).toBe(false);
  await expect.poll(() => playingCameras(ben)).toBe(0);
  // There is time to open the video again.
  await ben.video.waitForTimeout(10_000);
  await expect(everyone(ben.party)).toHaveCount(2);
  await expect(everyone(ben.party)).toHaveCount(1, { timeout: 30_000 });
  await expect.poll(async () => (await session(ana))?.state).toBe('away');
  expect((await session(ana))?.invite).toBe(invite);

  // The popup offers the way back, which opens the video again.
  await ana.openLobby();
  const popup = await ana.openPopup();
  await expect(popup.locator('#saved')).toContainText('Test film');
  await ana.pressLast(popup, 'Back to the party');
  await ana.video.waitForURL(`${web.url}/watch`);
  await ana.waitForParty();
  await expect(everyone(ben.party)).toHaveCount(2);
  await ben.control('play');
  await expectInSync(ana, ben, false);
});

test('opening the video again in time keeps the place in the party', async ({ web, person }) => {
  const [ana, ben] = await Promise.all([person('Ana'), person('Ben')]);
  await both(web, ana, ben);
  const { startedMs } = (await session(ben)) ?? {};
  await ben.video.close();
  await ben.openLobby();
  await ben.pressLast(await ben.openPopup(), 'Open video on localhost');
  await ben.video.waitForURL(`${web.url}/watch`);
  await ben.waitForParty();
  await ana.control('play');
  await expectInSync(ana, ben, false);
  await ben.video.waitForTimeout(31_000);
  await expect(everyone(ana.party)).toHaveCount(2);
  expect((await session(ben))?.startedMs).toBe(startedMs);
});

test('the camera stops where the chat cannot be', async ({ web, person }) => {
  const [ana, ben] = await Promise.all([person('Ana'), person('Ben')]);
  await both(web, ana, ben);
  await ana.party.locator('#camera').click();
  await expect.poll(() => capturing(ana)).toBe(true);
  // Loads, but we have no access to it.
  await ana.context.route('https://example.org/', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<h1>Elsewhere</h1>' }),
  );
  await ana.video.goto('https://example.org/');
  await expect.poll(() => capturing(ana), { timeout: 5000 }).toBe(false);
  await expect(everyone(ben.party)).toHaveCount(2);
});

test('the invite stays in the memory of the browser', async ({ web, person }) => {
  const ana = await person('Ana');
  const logged: string[] = [];
  ana.context.on('console', (message) => logged.push(message.text()));
  await ana.openVideo(`${web.url}/watch`);
  await ana.host();
  const invite = await ana.invite();
  expect((await session(ana))?.invite).toBe(invite);
  await ana.party.getByRole('button', { name: 'Settings' }).click();
  await ana.party.locator('#connection summary').click();
  const report = await ana.party.locator('#connection-log').textContent();
  const elsewhere = await ana.inside(
    async () => JSON.stringify([await chrome.storage.local.get(), await chrome.storage.sync.get()]),
    undefined,
  );
  const page = await ana.video.evaluate(() => [
    document.documentElement.outerHTML,
    JSON.stringify([{ ...localStorage }, { ...sessionStorage }, location.href]),
  ]);
  // Its first characters only say what kind of code it is.
  const secret = invite.slice(5, 40);
  for (const text of [report, elsewhere, ...page, ...logged]) expect(text).not.toContain(secret);

  await ana.party.locator('#settings-close').click();
  await ana.leave();
  await expect.poll(() => session(ana)).toBeUndefined();
});

test('the party comes back when its hidden page stops', async ({ web, person }) => {
  const [ana, ben] = await Promise.all([person('Ana'), person('Ben')]);
  await ana.openVideo(`${web.url}/watch`);
  await ana.host();
  const invite = await ana.invite();
  // A page that fails as soon as it starts would not be started again.
  await ana.video.waitForTimeout(5500);
  const first = (await session(ana))?.startedMs;
  await ana.stopHiddenPage();
  await expect.poll(async () => (await session(ana))?.startedMs).not.toBe(first);
  await ana.waitForParty();
  await expect(ana.party.locator('body')).toHaveAttribute('data-host', 'true');
  expect(await ana.invite()).toBe(invite);

  await ben.join(invite);
  await ben.openSharedVideo();
  await expect(everyone(ana.party)).toHaveCount(2);
  await ben.video.waitForTimeout(5500);
  await ben.stopHiddenPage();
  await ben.waitForParty();
  await expect(everyone(ben.party)).toHaveCount(2);
  await expect(everyone(ana.party)).toHaveCount(2);
  await ana.control('play');
  await expectInSync(ana, ben, false);
});
