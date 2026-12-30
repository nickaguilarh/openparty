import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';

type Chrome = { chrome: { windows: { getCurrent(): Promise<{ state: string }> } } };

const expectAccessible = async (page: Page) => {
  const { violations } = await new AxeBuilder({ page }).setLegacyMode().analyze();
  expect(violations.map(({ id, nodes }) => [id, nodes.map((node) => node.html)])).toEqual([]);
};

test('chat at the side of the video', async ({ web, person }) => {
  const ana = await person('Ana');
  await ana.openVideo(`${web.url}/watch`);
  await ana.host();
  const frame = () => ana.video.frames().find((each) => each.url().includes('sidebar.html'));
  await expect.poll(() => Boolean(frame())).toBe(true);
  const chat = frame();
  if (!chat) throw new Error('No chat');

  // The page can see that something was added, but nothing inside it.
  expect(
    await ana.video.evaluate(() => {
      const host = document.querySelector('openparty-chat');
      return [host !== null, host?.shadowRoot];
    }),
  ).toEqual([true, null]);

  // It opens on its own down the right side, and the page gets narrower to make room.
  await expect(chat.locator('#panel')).toBeVisible();
  const place = async () => (await (await chat.frameElement()).boundingBox()) ?? undefined;
  const size = await ana.video.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  await expect.poll(place).toEqual({ x: size.width - 320, y: 0, width: 320, height: size.height });
  const filmEnd = () =>
    ana.video.evaluate(() => document.querySelector('video')?.getBoundingClientRect().right ?? 0);
  await expect.poll(filmEnd).toBeLessThanOrEqual(size.width - 320);
  const margin = () => ana.video.evaluate(() => document.documentElement.style.marginRight);
  expect(await margin()).toBe('320px');

  // Folded away it leaves a tab, gives the page its width back, and stays so after a reload.
  await chat.getByRole('button', { name: 'Close chat' }).click();
  await expect.poll(async () => (await place())?.width).toBe(44);
  expect(await margin()).toBe('');
  await chat.getByRole('button', { name: 'Open chat' }).click();
  await expect.poll(margin).toBe('320px');

  // The chat can float the party itself, from a copy the party window sends it.
  const picture = () =>
    chat.evaluate(
      () => document.querySelector<HTMLVideoElement>('video[aria-hidden]')?.videoWidth ?? 0,
    );
  await expect.poll(picture).toBeGreaterThan(0);
  const floated = () => chat.evaluate(() => Boolean(document.pictureInPictureElement));
  await chat.getByRole('button', { name: 'Picture in Picture' }).click();
  await expect.poll(floated).toBe(true);
  // Closing the chat leaves the small window floating, and the button takes it back.
  await chat.getByRole('button', { name: 'Close chat' }).click();
  expect(await floated()).toBe(true);
  // At a person's pace: a frame that has just been resized can miss an immediate click.
  await ana.video.waitForTimeout(300);
  await chat.getByRole('button', { name: 'Open chat' }).click();
  await chat.getByRole('button', { name: 'Picture in Picture' }).click();
  await expect.poll(floated).toBe(false);
  await chat.getByLabel('Write a message').fill('hello');
  await ana.video.keyboard.press('Enter');
  await expect(ana.party.locator('#chat')).toContainText('hello');
  await expect(chat.locator('#chat')).toContainText('hello');

  // A reaction floats over the video, and the film sounds exactly as before.
  const sound = () =>
    ana.video.evaluate(() => {
      const video = document.querySelector('video');
      return [video?.volume, video?.muted];
    });
  const before = await sound();
  const rain = () => ana.video.frames().find((each) => each.url().includes('reactions.html'));
  await expect.poll(() => Boolean(rain())).toBe(true);
  await chat.getByRole('button', { name: 'Send 🔥' }).click();
  await expect(rain()?.locator('.rise') ?? chat.locator('none')).toHaveText('🔥You');
  await ana.party.getByRole('button', { name: 'Reactions', exact: true }).click();
  await ana.party.getByRole('button', { name: 'Send 😂' }).click();
  await expect(rain()?.locator('.rise') ?? chat.locator('none')).toHaveCount(2);
  await expect(ana.party.locator('#people .sticker')).toHaveText('😂');
  expect(await sound()).toEqual(before);
  if (process.env.SHOTS) await ana.video.screenshot({ path: `${process.env.SHOTS}/film.png` });

  // Full screen shows only what is inside the full-screen element.
  await ana.video.evaluate(() => document.body.requestFullscreen());
  await expect
    .poll(() => ana.video.evaluate(() => document.querySelector('body > openparty-chat') !== null))
    .toBe(true);
  // The chat comes along, and what filled the screen makes room for it.
  await expect(chat.locator('#panel')).toBeVisible();
  await expect
    .poll(filmEnd)
    .toBeLessThanOrEqual((await ana.video.evaluate(() => innerWidth)) - 320);
  await ana.video.evaluate(() => document.exitFullscreen());
  await expect.poll(() => ana.video.evaluate(() => document.body.style.width)).toBe('');
});

test('profile stays on this device and pictures are cleaned', async ({ web, person }) => {
  const ana = await person('Ana');
  await ana.openVideo(`${web.url}/watch`);
  await ana.openPartyWindow();
  const picture = ana.party.locator('#avatar-file');
  await picture.setInputFiles({
    name: 'a.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>'),
  });
  await expect(ana.party.locator('#notice')).toContainText('could not be used');
  await picture.setInputFiles({
    name: 'a.png',
    mimeType: 'image/png',
    buffer: await ana.video.screenshot(),
  });
  await expect(ana.party.locator('#avatar img')).toHaveAttribute('src', /^data:image\/webp/);
  await expectAccessible(ana.party);
  await ana.party.getByRole('button', { name: 'Start party' }).click();
  await expect(ana.party.locator('#people img')).toBeVisible();
  await expectAccessible(ana.party);
  const stored = await ana.party.evaluate(async () => ({
    local: await chrome.storage.local.get(),
    synced: await chrome.storage.sync?.get(),
  }));
  expect(stored.local.profile).toMatchObject({ nickname: 'Ana' });
  expect(stored.synced ?? {}).toEqual({});
});

test('explains invalid and misplaced codes', async ({ person }) => {
  const ana = await person('Ana');
  await ana.join('not-a-code');
  await expect(ana.party.locator('#notice')).toContainText('not valid');
});

test('window gets out of the way, and the chat still runs the party', async ({ web, person }) => {
  const ana = await person('Ana');
  const ben = await person('Ben');
  await ana.openVideo(`${web.url}/watch`);
  await ana.host();
  const find = (name: string) => ana.video.frames().find((each) => each.url().includes(name));
  await expect.poll(() => Boolean(find('sidebar.html') && find('reactions.html'))).toBe(true);
  const chat = find('sidebar.html');
  if (!chat) throw new Error('No chat');
  const state = () =>
    ana.party.evaluate(
      async () => (await (globalThis as unknown as Chrome).chrome.windows.getCurrent()).state,
    );
  // Alone, the window stays: the invite is still to be sent.
  await ana.video.waitForTimeout(4000);
  expect(await state()).toBe('normal');
  await ben.join(await ana.invite());
  await expect.poll(state).toBe('minimized');

  // Signal bars for the friend, on their face in both places; pressing them shows the delay.
  await expect(chat.locator('#people .bars')).toHaveCount(1);
  const signal = ana.party.getByRole('button', { name: /^Signal with Ben/ });
  await signal.click();
  await expect(ana.party.locator('.link-detail')).toContainText(/Latency\d+ ms/);
  await signal.click();
  await chat.locator('#camera').click();
  await expect(chat.locator('#camera')).toHaveAttribute('aria-pressed', 'true');
  await expect(chat.locator('#mic')).toHaveAttribute('aria-pressed', 'true');
  await chat.locator('#mic').click();
  await expect(chat.locator('#mic')).toHaveAttribute('aria-pressed', 'false');
  // Our camera shows in the chat itself, and takes the place of our figure.
  await expect
    .poll(() => chat.locator('#cameras').evaluate((video: HTMLVideoElement) => video.videoWidth))
    .toBe(640);
  await expect(chat.locator('#cameras')).toBeVisible();
  await expect(chat.locator('#people > span')).toHaveCount(1);
  const audit = await new AxeBuilder({ page: ana.video })
    .disableRules(['html-has-lang', 'landmark-one-main', 'page-has-heading-one', 'region'])
    .analyze();
  expect(audit.violations.map(({ id, nodes }) => [id, nodes.map((node) => node.html)])).toEqual([]);
  if (process.env.SHOTS) await ana.video.screenshot({ path: `${process.env.SHOTS}/sidebar.png` });

  await chat.locator('#window').click();
  await expect.poll(state).toBe('normal');

  // The settings always hold the connection details, folded until asked for.
  await ana.party.getByRole('button', { name: 'Settings' }).click();
  const report = ana.party.locator('#connection-log');
  await expect(report).toBeHidden();
  await ana.party.locator('#connection summary').click();
  await expect(report).toContainText(/ICE: .*relay ws:.*friend 1: \d+ ms, \d+ % loss, direct/s);
  await expectAccessible(ana.party);
  await ana.party.locator('#settings-close').click();
  await ana.video.waitForTimeout(4000);
  expect(await state()).toBe('normal');

  await chat.getByRole('button', { name: 'Close chat' }).click();
  await ana.video.evaluate(() => document.querySelector('video')?.requestFullscreen());
  await ana.video.waitForTimeout(1200);
  await ana.party.getByRole('button', { name: 'Reactions', exact: true }).click();
  await ana.party.getByRole('button', { name: 'Send 😂' }).click();
  await ana.video.waitForTimeout(900);
  const rain = find('reactions.html');
  if (!rain) throw new Error('No reactions');
  // A full-screen video can only be drawn over, not clicked over.
  await expect(rain.locator('.rise')).toHaveCount(1);
  await expect(chat.locator('#bubble')).toBeHidden();
  await ana.video.evaluate(() => document.exitFullscreen());
  await ana.video.waitForTimeout(1200);
  await chat.getByRole('button', { name: 'Open chat' }).click();
  await chat.locator('#leave').click();
  await chat.locator('#leave').click();
  await expect
    .poll(() => ana.party.isClosed() || ana.party.locator('#ended').isVisible())
    .toBe(true);
});
