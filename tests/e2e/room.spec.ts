import type { Frame } from '@playwright/test';
import { expect, expectAccessible, type Person, shot, test } from './fixtures.ts';

/** How wide the first camera is drawn. */
const cameraWidth = (page: Frame) =>
  page.evaluate(() => document.querySelector<HTMLElement>('.person.cam .figure')?.offsetWidth ?? 0);

/** Relays that never answer, until `mend`. */
const breakRelays = (person: Person) =>
  person.inside(async () => {
    const { settings } = (await chrome.storage.local.get('settings')) as { settings: object };
    const broken = { ...settings, relayUrls: ['ws://localhost:9'] };
    await chrome.storage.local.set({ settings: broken, working: settings });
  }, undefined);
const mend = (person: Person) =>
  person.inside(async () => {
    const { working } = await chrome.storage.local.get('working');
    await chrome.storage.local.set({ settings: working });
  }, undefined);

test('the row invites, shows people and opens their options', async ({ web, person }) => {
  const [ana, ben] = await Promise.all([person('Ana'), person('Ben')]);
  await ana.openVideo(`${web.url}/watch`);
  await ana.host();
  await shot(ana.video, 'alone');
  await expect(ana.party.locator('#people .empty')).toHaveCount(3);
  await expect(ana.party.locator('#invite-text')).toHaveValue(/op1r\./);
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
  await shot(ben.video, 'missing');
  await expectAccessible(ben.party);
  await ben.openSharedVideo();
  await ana.control('play');
  await expect(ana.party.locator('#status')).toHaveText('Watching together');
  await expect(ana.party.locator('#status-detail')).toHaveText('2 people');
  // With company, a button takes the place of the free seats.
  await expect(ana.party.locator('#people .empty')).toHaveCount(0);
  await ana.party.locator('#invite').click();
  await expect(ana.party.locator('#announce')).toHaveText('Invite copied');

  await Promise.all([ana, ben].map((each) => each.party.locator('#mic').click()));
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
  // A lone camera takes nearly the whole 320 px of the chat.
  expect(await cameraWidth(ana.party)).toBeGreaterThan(270);
  await ben.party.getByLabel('Write a message').fill('who has the popcorn?');
  await ben.video.keyboard.press('Enter');
  await expect(ana.party.locator('#chat')).toContainText('popcorn');
  await shot(ana.video, 'call');

  await ana.party.getByRole('button', { name: /^Ben,/ }).click();
  await ana.party.getByLabel('Volume of Ben').fill('0.3');
  await ana.party.getByRole('button', { name: 'Mute Ben' }).click();
  await expect(ana.party.getByRole('button', { name: 'Unmute Ben' })).toBeVisible();
  await expect.poll(() => ana.voices()).toEqual([[0.3, true]]);
  await shot(ana.video, 'person');
  await expectAccessible(ana.party);
  await ana.video.keyboard.press('Escape');
  await expect(ana.party.locator('#person')).toBeHidden();
  await expect(ana.party.getByRole('button', { name: /^Ben,/ })).toBeFocused();

  // Ben comes back as someone new, with the volume Ana chose but not muted.
  await ben.party.locator('#call-leave').click();
  await ben.close();
  await expect(ana.party.locator('#people li:not(.empty)')).toHaveCount(1);
  const again = await person('Ben');
  await again.join(invite);
  await again.party.locator('#mic').click();
  await expect.poll(() => ana.voices()).toEqual([[0.3, false]]);
  await ana.party.getByRole('button', { name: /^Ben,/ }).click();
  await expect(ana.party.getByLabel('Volume of Ben')).toHaveValue('0.3');
  await expect(ana.party.getByRole('button', { name: 'Mute Ben' })).toBeVisible();
});

test('Picture in Picture floats friends, messages and reactions', async ({ web, person }) => {
  const [ana, ben] = await Promise.all([person('Ana'), person('Ben')]);
  await ana.openVideo(`${web.url}/watch`);
  await ana.host();
  await ben.join(await ana.invite());
  await ben.openSharedVideo();
  await ana.control('play');
  await Promise.all([ana, ben].map((each) => each.party.locator('#mic').click()));
  await ben.party.locator('#camera').click();
  await expect(ana.party.locator('#people .cam')).toHaveCount(1);

  // What floats is a video of a drawing, so its frames are what can be checked.
  const chat = ana.party;
  const frames = () =>
    chat.evaluate(
      () =>
        document.querySelector<HTMLVideoElement>('[aria-hidden] > video')?.getVideoPlaybackQuality()
          .totalVideoFrames ?? 0,
    );
  const perSecond = async () => {
    const before = await frames();
    await ana.video.waitForTimeout(2000);
    return ((await frames()) - before) / 2;
  };
  await expect.poll(frames).toBeGreaterThan(0);
  // Drawing costs, so until it floats it is only kept ready.
  expect(await perSecond()).toBeLessThan(4);
  const floated = () => chat.evaluate(() => Boolean(document.pictureInPictureElement));
  await chat.getByRole('button', { name: 'Picture in Picture' }).click();
  await expect.poll(floated).toBe(true);
  expect(await perSecond()).toBeGreaterThan(8);
  // The chat keeps its own row.
  await expect(chat.locator('#people li:not(.empty)')).toHaveCount(2);

  await ben.party.getByRole('button', { name: 'Send 👏' }).click();
  await expect(chat.locator('#people .sticker')).toHaveText('👏');
  await ben.party.getByLabel('Write a message').fill('<b>no spoilers</b>');
  await ben.video.keyboard.press('Enter');
  await expect(chat.locator('#chat')).toContainText('<b>no spoilers</b>');

  await chat.getByRole('button', { name: 'Picture in Picture' }).click();
  await expect.poll(floated).toBe(false);
  // It can be opened again.
  await chat.getByRole('button', { name: 'Picture in Picture' }).click();
  await expect.poll(floated).toBe(true);
});

test('settings are saved and explained', async ({ web, person }) => {
  const ana = await person('Ana');
  await ana.openVideo(`${web.url}/watch`);
  await ana.host();
  await ana.openSettings('Network');
  await ana.party.getByLabel(/^Relays/).fill('http://wrong');
  await ana.party.getByRole('button', { name: 'Save' }).click();
  await expect(ana.party.locator('#settings-notice')).toContainText('not valid');
  await ana.party.getByLabel(/^Relays/).fill('wss://relay.example');
  await ana.party.getByRole('button', { name: 'Save' }).click();
  await expect(ana.party.locator('#settings-notice')).toHaveText('Saved');
  await shot(ana.video, 'settings');
  await expectAccessible(ana.party);
});

test('a failed connection can be tried again with the same invite', async ({ web, person }) => {
  const [ana, ben] = await Promise.all([person('Ana'), person('Ben')]);
  await ana.openVideo(`${web.url}/watch`);
  await ana.host();
  const invite = await ana.invite();
  await breakRelays(ben);
  await ben.join(invite);
  // Five retries on its own before giving up, each written down.
  await expect(ben.party.locator('#status-detail')).toHaveText('Trying again: 1 of 5');
  await expect(ben.party.locator('#status')).toHaveText('We could not connect you', {
    timeout: 45_000,
  });
  await expect(ben.party.locator('#debug-log')).toContainText('retry 5 of 5');
  await expect(ben.party.locator('#debug-log')).toContainText('relay ws://localhost:9: closed');
  await shot(ben.video, 'failed');
  await expectAccessible(ben.party);
  // Only what helps is left, and closing the settings goes back to what opened them.
  await expect(ben.party.locator('#conversation')).toBeHidden();
  await expect(ben.party.locator('#mic')).toBeHidden();
  await ben.party.getByRole('button', { name: 'Open settings' }).click();
  await expect(ben.party.getByLabel(/^Relays/)).toBeVisible();
  await ben.video.keyboard.press('Escape');
  await expect(ben.party.locator('#failed-settings')).toBeFocused();
  await mend(ben);
  await ben.party.getByRole('button', { name: 'Try again' }).click();
  await ben.waitForParty();
  await expect(ben.party.locator('#people li:not(.empty)')).toHaveCount(2);
});

test('a retry connects by itself once the relay answers', async ({ web, person }) => {
  const [ana, ben] = await Promise.all([person('Ana'), person('Ben')]);
  await ana.openVideo(`${web.url}/watch`);
  await ana.host();
  const invite = await ana.invite();
  await breakRelays(ben);
  await ben.join(invite);
  await expect(ben.party.locator('#status-detail')).toContainText('Trying again');
  await expect(ben.party.getByLabel('Write a message')).toBeDisabled();
  await expect(ben.party.locator('#mic')).toBeDisabled();
  await shot(ben.video, 'connecting');
  await expectAccessible(ben.party);
  await mend(ben);
  await expect(ben.party.locator('#people li:not(.empty)')).toHaveCount(2);
  await expect(ben.party.getByLabel('Write a message')).toBeEnabled();
  await expect(ben.party.locator('#debug')).toBeHidden();
});

test('eight people fit in the chat', async ({ web, person }) => {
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
  await shot(ana.video, 'eight');
  const width = await ana.party.evaluate(() => [document.body.scrollWidth, innerWidth]);
  expect(width[0]).toBeLessThanOrEqual(width[1] ?? 0);
});
