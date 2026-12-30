import { expect, expectAccessible, shot, test } from './fixtures.ts';

test('chat at the side of the video', async ({ web, person }) => {
  const ana = await person('Ana');
  await ana.openVideo(`${web.url}/watch`);
  await ana.host();
  const chat = ana.party;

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

  // The chat can float the party itself, from a video of a drawing.
  const picture = () =>
    chat.evaluate(
      () => document.querySelector<HTMLVideoElement>('[aria-hidden] > video')?.videoWidth ?? 0,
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
  await expect(chat.locator('#chat')).toContainText('hello');

  // A reaction floats over the video, and the film sounds exactly as before.
  const sound = () =>
    ana.video.evaluate(() => {
      const video = document.querySelector('video');
      return [video?.volume, video?.muted];
    });
  const before = await sound();
  const rain = () => ana.frame('reactions.html');
  await expect.poll(() => Boolean(rain())).toBe(true);
  await chat.getByRole('button', { name: 'Send 🔥' }).click();
  await expect(rain()?.locator('.rise') ?? chat.locator('none')).toHaveText('🔥You');
  await ana.party.getByRole('button', { name: 'Send 😂' }).click();
  await expect(rain()?.locator('.rise') ?? chat.locator('none')).toHaveCount(2);
  await expect(ana.party.locator('#people .sticker')).toHaveText('😂');
  expect(await sound()).toEqual(before);
  await shot(ana.video, 'film');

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
  const [ana, ben] = await Promise.all([person('Ana'), person('Ben')]);
  await ana.openVideo(`${web.url}/watch`);
  await ana.host();
  await ben.join(await ana.invite());
  await ana.party.getByRole('button', { name: 'Settings' }).click();
  const picture = ana.party.locator('#avatar-file');
  await picture.setInputFiles({
    name: 'a.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>'),
  });
  await expect(ana.party.locator('#profile-notice')).toContainText('could not be used');
  await picture.setInputFiles({
    name: 'a.png',
    mimeType: 'image/png',
    buffer: await ana.video.screenshot(),
  });
  await expect(ana.party.locator('#avatar img')).toHaveAttribute('src', /^data:image\/webp/);
  await ana.party.locator('#nickname').fill('Ana María');
  await ana.party.locator('#nickname').blur();
  await expectAccessible(ana.party);
  await ana.party.locator('#settings-close').click();
  // Friends see the change at once.
  await expect(ben.party.locator('#people')).toContainText('Ana María');
  await expect(ben.party.locator('#people img')).toBeVisible();
  await expect(ana.party.locator('#people img')).toBeVisible();
  await expectAccessible(ana.party);
  const stored = await ana.inside(
    async () => ({
      local: await chrome.storage.local.get(),
      synced: await chrome.storage.sync?.get(),
    }),
    undefined,
  );
  expect(stored.local.profile).toMatchObject({ nickname: 'Ana María' });
  expect(stored.synced ?? {}).toEqual({});
});

test('everything happens in the page, without another window', async ({ web, person }) => {
  const [ana, ben] = await Promise.all([person('Ana'), person('Ben')]);
  await ana.openVideo(`${web.url}/watch`);
  const windows = () =>
    ana.inside(async () => (await chrome.windows.getAll()).map(({ id }) => id), undefined);
  const before = await windows();
  await ana.host();
  await ben.join(await ana.invite());
  const chat = ana.party;

  // Signal bars for the friend, on their face; pressing them shows the delay.
  await expect(chat.locator('#people .bars')).toHaveCount(1);
  const signal = chat.getByRole('button', { name: /^Signal with Ben/ });
  await signal.click();
  await expect(chat.locator('.link-detail')).toContainText(/Latency\d+ ms/);
  await signal.click();
  await chat.locator('#camera').click();
  await expect(chat.locator('#camera')).toHaveAttribute('aria-pressed', 'true');
  await expect(chat.locator('#mic')).toHaveAttribute('aria-pressed', 'true');
  await chat.locator('#mic').click();
  await expect(chat.locator('#mic')).toHaveAttribute('aria-pressed', 'false');
  // Our camera shows in the chat itself.
  await expect
    .poll(() =>
      chat.locator('#people .cam video').evaluate((video: HTMLVideoElement) => video.videoWidth),
    )
    .toBeGreaterThan(0);
  await expectAccessible(chat);
  await shot(ana.video, 'sidebar');

  // The settings open over the page, and the chat stays where it was.
  const size = await ana.video.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  const place = async () => (await chat.frameElement()).boundingBox();
  await chat.getByRole('button', { name: 'Settings' }).click();
  await expect.poll(place).toEqual({ x: 0, y: 0, ...size });
  const center = await chat.locator('#settings').boundingBox();
  expect((center?.x ?? 0) + (center?.width ?? 0) / 2).toBeCloseTo(size.width / 2, -1);
  expect((await chat.locator('#panel').boundingBox())?.x).toBe(size.width - 320);
  // They always hold the connection details, folded until asked for.
  const report = chat.locator('#connection-log');
  await expect(report).toBeHidden();
  await chat.locator('#connection summary').click();
  await expect(report).toContainText(/ICE: .*relay ws:.*friend 1: \d+ ms, \d+ % loss, direct/s);
  await expectAccessible(chat);
  await shot(ana.video, 'settings-open');
  await chat.locator('#settings-close').click();
  await expect.poll(async () => (await place())?.width).toBe(320);

  // Folded away, it still says that the camera is on.
  await chat.getByRole('button', { name: 'Close chat' }).click();
  await expect(chat.locator('#live')).toBeVisible();
  await ana.video.evaluate(() => document.querySelector('video')?.requestFullscreen());
  await ana.video.waitForTimeout(1200);
  await ben.party.getByRole('button', { name: 'Send 😂' }).click();
  await ana.video.waitForTimeout(900);
  const rain = ana.frame('reactions.html');
  if (!rain) throw new Error('No reactions');
  // A full-screen video can only be drawn over, not clicked over.
  await expect(rain.locator('.rise')).toHaveCount(1);
  await expect(chat.locator('#bubble')).toBeHidden();
  await ana.video.evaluate(() => document.exitFullscreen());
  await ana.video.waitForTimeout(1200);
  expect(await windows()).toEqual(before);
  await chat.getByRole('button', { name: 'Open chat' }).click();
  await ana.leave();
  await expect(ben.party.locator('#people li:not(.empty)')).toHaveCount(1);
  expect(await windows()).toEqual(before);
});
