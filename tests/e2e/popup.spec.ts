import { readFileSync } from 'node:fs';
import { expect, test } from './fixtures.ts';

const joinPage = readFileSync(new URL('../../apps/join-page/index.html', import.meta.url), 'utf8');

test('the popup starts a party, and joins one from an invite link', async ({ web, person }) => {
  const [ana, ben] = await Promise.all([person('Ana'), person('Ben')]);
  await ana.openVideo(`${web.url}/watch`);
  const popup = await ana.openPopup();
  await expect(popup.locator('#site')).toContainText('localhost');
  const started = ana.context.waitForEvent('page');
  await popup.getByRole('button', { name: 'Start a party here' }).click();
  ana.party = await started;
  await ana.party.getByLabel('Nickname').fill('Ana');
  await ana.party.getByRole('button', { name: 'Start party' }).click();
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
  const joined = ben.context.waitForEvent('page');
  await joinPopup.getByRole('button', { name: 'Join the party' }).click();
  ben.party = await joined;
  await expect(ben.party.locator('#code')).toHaveValue(invite);
  await ben.party.getByLabel('Nickname').fill('Ben');
  await ben.party.getByRole('button', { name: 'Join', exact: true }).click();
  await expect(ben.party.locator('#people li:not(.empty)')).toHaveCount(2);
  expect(requests).toEqual(['http://localhost/join']);
});
