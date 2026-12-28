import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';

const expectAccessible = async (page: Page) => {
  const { violations } = await new AxeBuilder({ page }).setLegacyMode().analyze();
  expect(violations.map(({ id, nodes }) => [id, nodes.map((node) => node.html)])).toEqual([]);
};

test('chat over the video', async ({ web, person }) => {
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

  await chat.getByRole('button', { name: 'Open chat' }).click();
  await chat.getByLabel('Write a message').fill('hello');
  await ana.video.keyboard.press('Enter');
  await expect(ana.party.locator('#chat')).toContainText('hello');
  await expect(chat.locator('#chat')).toContainText('hello');

  // Players keep their controls at the bottom, so the chat must end above them.
  const box = await (await chat.frameElement()).boundingBox();
  expect(box?.width).toBe(320);
  const height = await ana.video.evaluate(() => innerHeight);
  expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThan(height - 100);

  // Full screen shows only what is inside the full-screen element.
  await ana.video.evaluate(() => document.body.requestFullscreen());
  await expect
    .poll(() => ana.video.evaluate(() => document.querySelector('body > openparty-chat') !== null))
    .toBe(true);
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
