import { readFileSync } from 'node:fs';
import { expect, expectAccessible, test } from './fixtures.ts';

const joinPage = readFileSync(new URL('../../apps/join-page/index.html', import.meta.url), 'utf8');

test('the popup starts a party, and joins one from an invite link', async ({ web, person }) => {
  const [ana, ben] = await Promise.all([person('Ana'), person('Ben')]);
  await ana.openVideo(`${web.url}/watch`);
  const popup = await ana.openPopup();
  await expect(popup.locator('#site')).toContainText('localhost');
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
  await again.locator('#mic').click();
  await expect(again.locator('#mic')).toHaveAttribute('aria-pressed', 'true');
  await expect(ben.party.locator('#mic')).toHaveAttribute('aria-pressed', 'true');
  await ana.party.locator('#mic').click();
  await again.locator('#camera').click();
  await expect(ana.party.locator('#people .cam')).toHaveCount(1);
  const closed = again.waitForEvent('close');
  await again.locator('#leave').click();
  await again.locator('#leave').click();
  await closed;
  await expect(ana.party.locator('#people li:not(.empty)')).toHaveCount(1);
  expect(requests).toEqual(['http://localhost/join']);
});

test('explains invalid and misplaced codes', async ({ person }) => {
  const ana = await person('Ana');
  await ana.openLobby();
  const popup = await ana.openPopup();
  await popup.getByLabel('Invite link or code').fill('not-a-code');
  await expect(popup.locator('#notice')).toContainText('not valid');
  await expect(popup.getByRole('button', { name: 'Join', exact: true })).toBeDisabled();
});
