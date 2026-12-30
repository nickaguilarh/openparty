import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';

const expectAccessible = async (page: Page) => {
  const { violations } = await new AxeBuilder({ page }).setLegacyMode().analyze();
  expect(violations.map(({ id, nodes }) => [id, nodes.map((node) => node.html)])).toEqual([]);
};
/** Saves a picture to look at when SHOTS names a folder. */
/** How wide the first camera is drawn. */
const cameraWidth = (page: Page) =>
  page.evaluate(() => document.querySelector<HTMLElement>('.person.cam .figure')?.offsetWidth ?? 0);
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
};

test('the row invites, shows people and opens their options', async ({ web, person }) => {
  const [ana, ben] = await Promise.all([person('Ana'), person('Ben')]);
  await ana.openVideo(`${web.url}/watch`);
  await ana.host();
  await shot(ana.party, 'alone');
  await expect(ana.party.locator('#people .empty')).toHaveCount(3);
  const invite = await ana.invite();

  // A free seat copies the same invite.
  await ana.party.evaluate(() => {
    document.body.dataset.copied = '';
  });
  await ana.party.locator('#people .empty button').first().click();
  await expect(ana.party.locator('body')).toHaveAttribute('data-copied', invite);
  await expect(ana.party.locator('#announce')).toHaveText('Invite copied');
  await expect(ana.party.locator('#people .empty .name').first()).toHaveText('Invite');

  await ben.join(invite);
  await expect(ben.party.locator('#status')).toHaveText('The party has started');
  await shot(ben.party, 'missing');
  await expectAccessible(ben.party);
  await ben.openSharedVideo();
  await ana.control('play');
  await expect(ana.party.locator('#status')).toHaveText('Watching together');
  await expect(ana.party.locator('#people .empty')).toHaveCount(2);

  await Promise.all([ana, ben].map((each) => each.party.locator('#call-join').click()));
  await Promise.all(
    [ana, ben].map((each) => each.party.locator('#mic[aria-pressed=true]').waitFor()),
  );
  await ben.party.locator('#camera').click();
  await expect
    .poll(() =>
      ana.party.evaluate(
        () => document.querySelector<HTMLVideoElement>('#people .cam video')?.videoWidth,
      ),
    )
    .toBeGreaterThan(0);
  // A lone camera takes nearly the whole 400 px window.
  expect(await cameraWidth(ana.party)).toBeGreaterThan(340);
  await ben.party.getByLabel('Write a message').fill('who has the popcorn?');
  await ben.party.keyboard.press('Enter');
  await expect(ana.party.locator('#chat')).toContainText('popcorn');
  await shot(ana.party, 'call');

  await ana.party.getByRole('button', { name: /^Ben,/ }).click();
  await ana.party.getByLabel('Volume of Ben').fill('0.3');
  await ana.party.getByRole('button', { name: 'Mute Ben' }).click();
  await expect(ana.party.getByRole('button', { name: 'Unmute Ben' })).toBeVisible();
  expect(
    await ana.party.evaluate(() => {
      const audio = document.querySelector('audio');
      return [audio?.volume, audio?.muted];
    }),
  ).toEqual([0.3, true]);
  await shot(ana.party, 'person');
  await expectAccessible(ana.party);
  await ana.party.keyboard.press('Escape');
  await expect(ana.party.locator('#person')).toBeHidden();
  await expect(ana.party.getByRole('button', { name: /^Ben,/ })).toBeFocused();

  // Ben comes back as someone new, with the volume Ana chose but not muted.
  await ben.party.locator('#call-leave').click();
  await ben.close();
  await expect(ana.party.locator('#people li:not(.empty)')).toHaveCount(1);
  const again = await person('Ben');
  await again.join(invite);
  await again.party.locator('#call-join').click();
  await expect
    .poll(() =>
      ana.party.evaluate(() => {
        const audio = document.querySelector('audio');
        return [audio?.volume, audio?.muted];
      }),
    )
    .toEqual([0.3, false]);
});

test('Picture in Picture shows friends, messages and controls', async ({ web, person }) => {
  const [ana, ben] = await Promise.all([person('Ana'), person('Ben')]);
  await ana.openVideo(`${web.url}/watch`);
  await ana.host();
  await ben.join(await ana.invite());
  await ben.openSharedVideo();
  await ana.control('play');
  await Promise.all([ana, ben].map((each) => each.party.locator('#call-join').click()));
  await ben.party.locator('#camera').click();
  await expect(ana.party.locator('#people .cam')).toHaveCount(1);

  const opened = ana.context.waitForEvent('page');
  await ana.party.getByRole('button', { name: 'Picture in Picture' }).click();
  const floating = await opened;
  await floating.setViewportSize({ width: 360, height: 220 });
  await expect(floating.locator('.person')).toHaveCount(2);
  await expect
    .poll(() =>
      floating.evaluate(() => {
        const video = document.querySelector<HTMLVideoElement>('.cam video');
        return Boolean(video && video.videoWidth > 0 && !video.paused);
      }),
    )
    .toBe(true);
  expect(await cameraWidth(floating)).toBeGreaterThan(320);
  // The main window keeps its own row.
  await expect(ana.party.locator('#people li:not(.empty)')).toHaveCount(2);

  await ben.party.getByLabel('Write a message').fill('<b>no spoilers</b>');
  await ben.party.keyboard.press('Enter');
  await expect(floating.locator('.top')).toHaveText('Ben <b>no spoilers</b>');
  await shot(floating, 'pip');
  await floating.getByRole('button', { name: 'Microphone' }).click();
  await expect(ana.party.locator('#mic')).toHaveAttribute('aria-pressed', 'false');
  await expect(floating.getByRole('button', { name: 'Microphone' })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await shot(floating, 'pip-tools');

  // Reactions can be sent from the small window too, and show on whoever sent them.
  await floating.getByRole('button', { name: 'Reactions', exact: true }).click();
  await shot(floating, 'pip-reactions');
  await floating.getByRole('button', { name: 'Send ❤️' }).click();
  await expect(floating.locator('.sticker')).toHaveText('❤️');
  await expect(ben.party.locator('#people .sticker')).toHaveText('❤️');
  await ben.party.getByRole('button', { name: 'Reactions', exact: true }).click();
  await ben.party.getByRole('button', { name: 'Send 👏' }).click();
  await expect(floating.locator('.sticker')).toHaveCount(2);
  await ana.party.waitForTimeout(700);
  await shot(floating, 'pip-sticker');
  await shot(ben.party, 'party-reactions');
  await expectAccessible(ben.party);

  const closed = floating.waitForEvent('close');
  await floating.getByRole('button', { name: 'Back to the party window' }).click();
  await closed;
  // It can be opened again.
  const again = ana.context.waitForEvent('page');
  await ana.party.getByRole('button', { name: 'Picture in Picture' }).click();
  await expect((await again).locator('.person')).toHaveCount(2);
});

test('settings are saved and explained', async ({ web, person }) => {
  const ana = await person('Ana');
  await ana.openVideo(`${web.url}/watch`);
  await ana.openPartyWindow();
  await shot(ana.party, 'setup');
  await ana.party.getByRole('button', { name: 'Start party' }).click();
  await ana.party.getByRole('button', { name: 'Settings' }).click();
  await ana.party.getByText('Network', { exact: true }).click();
  await ana.party.getByLabel(/^Relays/).fill('http://wrong');
  await ana.party.getByRole('button', { name: 'Save' }).click();
  await expect(ana.party.locator('#settings-notice')).toContainText('not valid');
  await ana.party.getByLabel(/^Relays/).fill('wss://relay.example');
  await ana.party.getByRole('button', { name: 'Save' }).click();
  await expect(ana.party.locator('#settings-notice')).toHaveText('Saved');
  await shot(ana.party, 'settings');
  await expectAccessible(ana.party);
});

test('a failed connection can be tried again with the same invite', async ({ web, person }) => {
  const [ana, ben] = await Promise.all([person('Ana'), person('Ben')]);
  await ana.openVideo(`${web.url}/watch`);
  await ana.host();
  const invite = await ana.invite();
  await ben.openPartyWindow(invite);
  await ben.party.evaluate(async () => {
    const { settings } = (await chrome.storage.local.get('settings')) as { settings: object };
    const broken = { ...settings, relayUrls: ['ws://localhost:9'] };
    await chrome.storage.local.set({ settings: broken, working: settings });
  });
  await ben.party.getByRole('button', { name: 'Join', exact: true }).click();
  // Five retries on its own before giving up, each written down.
  await expect(ben.party.locator('#status-detail')).toHaveText('Trying again: 1 of 5');
  await expect(ben.party.locator('#status')).toHaveText('We could not connect you', {
    timeout: 45_000,
  });
  await expect(ben.party.locator('#debug-log')).toContainText('retry 5 of 5');
  await expect(ben.party.locator('#debug-log')).toContainText('relay ws://localhost:9: closed');
  await shot(ben.party, 'failed');
  await expectAccessible(ben.party);
  await ben.party.evaluate(async () => {
    const { working } = await chrome.storage.local.get('working');
    await chrome.storage.local.set({ settings: working });
  });
  await ben.party.getByRole('button', { name: 'Try again' }).click();
  await expect(ben.party.locator('#code')).toHaveValue(invite);
  await ben.party.getByRole('button', { name: 'Join', exact: true }).click();
  await expect(ben.party.locator('#people li:not(.empty)')).toHaveCount(2);
  await ana.party.locator('#leave').click();
});

test('a retry connects by itself once the relay answers', async ({ web, person }) => {
  const [ana, ben] = await Promise.all([person('Ana'), person('Ben')]);
  await ana.openVideo(`${web.url}/watch`);
  await ana.host();
  await ben.openPartyWindow(await ana.invite());
  await ben.party.evaluate(async () => {
    const { settings } = (await chrome.storage.local.get('settings')) as { settings: object };
    const broken = { ...settings, relayUrls: ['ws://localhost:9'] };
    await chrome.storage.local.set({ settings: broken, working: settings });
  });
  await ben.party.getByRole('button', { name: 'Join', exact: true }).click();
  await expect(ben.party.locator('#status-detail')).toContainText('Trying again');
  await ben.party.evaluate(async () => {
    const { working } = await chrome.storage.local.get('working');
    await chrome.storage.local.set({ settings: working });
  });
  await expect(ben.party.locator('#people li:not(.empty)')).toHaveCount(2);
  await expect(ben.party.locator('#debug')).toBeHidden();
  await ana.party.locator('#leave').click();
});

test('eight people fit in the window', async ({ web, person }) => {
  test.setTimeout(120_000);
  const names = ['Ana', 'Ben', 'Cat', 'Dan', 'Eva', 'Fay', 'Gil', 'Hal'];
  const people = await Promise.all(names.map((name) => person(name)));
  const [ana, ...guests] = people as [(typeof people)[0], ...typeof people];
  await ana.openVideo(`${web.url}/watch`);
  await ana.host();
  const invite = await ana.invite();
  await Promise.all(guests.map((guest) => guest.join(invite)));
  await expect(ana.party.locator('#people li:not(.empty)')).toHaveCount(8, { timeout: 45_000 });
  await expect(ana.party.locator('#people .empty')).toHaveCount(0);
  const colors = await ana.party.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('#people li')].map((each) =>
      each.style.getPropertyValue('--c'),
    ),
  );
  expect(new Set(colors).size).toBe(8);
  await shot(ana.party, 'eight');
  const width = await ana.party.evaluate(() => [document.body.scrollWidth, innerWidth]);
  expect(width[0]).toBeLessThanOrEqual(width[1] ?? 0);
});
