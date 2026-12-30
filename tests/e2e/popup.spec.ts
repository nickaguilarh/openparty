import { readFileSync } from 'node:fs';
import { expect, expectAccessible, test } from './fixtures.ts';

const joinPage = readFileSync(new URL('../../apps/join-page/index.html', import.meta.url), 'utf8');

test('the popup starts a party, and joins one from an invite link', async ({ web, person }) => {
  const [ana, ben] = await Promise.all([person('Ana'), person('Ben')]);
  await ana.openVideo(`${web.url}/watch`);
  const popup = await ana.openPopup();
  await expect(popup.locator('#site-only')).toContainText('localhost');
  await expectAccessible(popup);
  // Nobody comes in without a name.
  await popup.getByRole('button', { name: 'Start a party here' }).click();
  await expect(popup.getByLabel('Nickname')).toBeFocused();
  await popup.getByLabel('Nickname').fill('Ana');
  await ana.pressLast(popup, 'Start a party here');
  await ana.waitForParty();
  await expect(ana.party.locator('body')).toHaveAttribute('data-ready', 'true');
  const invite = await ana.invite();

  const requests: string[] = [];
  await ben.context.route('http://localhost/join', (route) => {
    requests.push(route.request().url());
    return route.fulfill({ contentType: 'text/html', body: joinPage });
  });
  await ben.openVideo(`http://localhost/join#${invite}`);
  const joinPopup = await ben.openPopup();
  await expect(joinPopup.locator('#site')).toContainText('saved you a seat');
  await expect(joinPopup.getByLabel('Invite link or code')).toHaveValue(invite);
  await joinPopup.getByLabel('Nickname').fill('Ben');
  await joinPopup.getByRole('button', { name: 'Join', exact: true }).click();
  await expect(joinPopup.locator('#people li')).toHaveCount(2);
  await expect(joinPopup.locator('#people')).toContainText('Ana');
  await expectAccessible(joinPopup);

  // The popup alone is enough to open the video, use the call and leave.
  await ben.pressLast(joinPopup, 'Open video on localhost');
  await ben.video.waitForURL(`${web.url}/watch`);
  await ben.waitForParty();
  const again = await ben.openPopup();
  await expect(again.locator('#status')).toHaveText('Paused');
  await expect(again.locator('#watching')).toHaveText('Test film · 2 people');
  await expect(again.locator('#people li')).toHaveCount(2);
  await expectAccessible(again);
  await again.locator('#mic').click();
  await expect(again.locator('#mic')).toHaveAttribute('aria-pressed', 'true');
  await expect(ben.party.locator('#mic')).toHaveAttribute('aria-pressed', 'true');
  await ana.party.locator('#mic').click();
  await again.locator('#camera').click();
  await expect(ana.party.locator('#people .cam')).toHaveCount(1);
  // The camera is not of the popup, and stays on without it.
  await again.close();
  await expect(ana.party.locator('#people .cam')).toHaveCount(1);
  const last = await ben.openPopup();
  await expect(last.locator('#camera')).toHaveAttribute('aria-pressed', 'true');
  const closed = last.waitForEvent('close');
  await last.locator('#leave').click();
  await last.locator('#leave').click();
  await closed;
  await expect(ana.party.locator('#people li:not(.empty)')).toHaveCount(1);
  expect(requests).toEqual(['http://localhost/join']);
});

test('explains invalid and misplaced codes, and keeps what was typed', async ({ person }) => {
  const ana = await person('Ana');
  await ana.openLobby();
  const popup = await ana.openPopup();
  await expect(popup.locator('#site')).toContainText('Open a page with a video');
  await expect(popup.getByRole('button', { name: 'Start a party here' })).toBeHidden();
  const code = popup.getByLabel('Invite link or code');
  const notice = popup.locator('#code-notice');
  // The keyboard is enough: Enter goes on from the name to the code, and then joins.
  await popup.getByLabel('Nickname').fill('Ana');
  await popup.keyboard.press('Enter');
  await expect(code).toBeFocused();
  await popup.keyboard.press('Enter');
  await expect(notice).toContainText('Paste the invite');
  await popup.keyboard.type('not-a-code');
  await expect(notice).toBeHidden();
  await popup.keyboard.press('Enter');
  await expect(notice).toContainText('not valid');
  await expect(code).toHaveAttribute('aria-invalid', 'true');
  await expect(code).toBeFocused();
  await expectAccessible(popup);

  // Going to another app for the code closes the popup.
  await popup.close();
  const again = await ana.openPopup();
  await expect(again.getByLabel('Nickname')).toHaveValue('Ana');
  await expect(again.getByLabel('Invite link or code')).toHaveValue('not-a-code');
  await expect(again.locator('#code-notice')).toContainText('not valid');
});

test('joins with a pasted link, and goes back to the video tab', async ({ web, person }) => {
  const [ana, ben] = await Promise.all([person('Ana'), person('Ben')]);
  await ana.openVideo(`${web.url}/watch`);
  await ana.host();
  const invite = await ana.invite();
  await ben.openLobby();
  const popup = await ben.openPopup();
  await popup.getByLabel('Nickname').fill('Ben');
  await popup.getByLabel('Invite link or code').fill(`https://example.org/join#${invite}`);
  await popup.keyboard.press('Enter');
  await expect(popup.locator('#status')).toHaveText('The party has started');
  await expect(popup.locator('#status-detail')).toContainText('Test film');
  await expect(popup.locator('#access-hint')).toContainText('localhost');
  // The invite is only kept as part of the party.
  await expect
    .poll(() => ben.inside(async () => (await chrome.storage.session.get('draft')).draft, null))
    .toBeUndefined();

  // From any other tab, the popup leads to the one with the video.
  const { video } = ana;
  await ana.openLobby();
  const remote = await ana.openPopup();
  await expect(remote.locator('#people li')).toHaveCount(2);
  await remote.evaluate(() => {
    navigator.clipboard.writeText = async (text) => {
      document.body.dataset.copied = text;
    };
  });
  await remote.getByRole('button', { name: 'Copy invite' }).click();
  await expect(remote.locator('body')).toHaveAttribute('data-copied', invite);
  const closed = remote.waitForEvent('close');
  await remote.getByRole('button', { name: 'Go to the video' }).click();
  await closed;
  const active = () =>
    ana.inside(async () => (await chrome.tabs.query({ active: true })).map((tab) => tab.url), null);
  await expect.poll(active).toContain(video.url());
});

test('a saved party can be forgotten', async ({ person }) => {
  const ana = await person('Ana');
  await ana.openLobby();
  await ana.inside(
    () =>
      chrome.storage.session.set({
        party: {
          id: 'old',
          state: 'away',
          mode: 'relay',
          role: 'guest',
          invite: 'op1r.old',
          alone: false,
          video: { url: 'http://localhost/watch', title: 'Test film' },
          startedMs: 0,
        },
      }),
    null,
  );
  const popup = await ana.openPopup();
  await expect(popup.getByRole('button', { name: 'Back to the party' })).toBeVisible();
  await expect(popup.locator('#saved-text')).toContainText('Test film, on localhost.');
  await expect(popup.getByLabel('Nickname')).toBeHidden();
  await expectAccessible(popup);
  await popup.getByRole('button', { name: 'Forget this party' }).click();
  await expect(popup.getByLabel('Nickname')).toBeFocused();
  expect(
    await ana.inside(async () => (await chrome.storage.session.get('party')).party, null),
  ).toBeUndefined();
});
