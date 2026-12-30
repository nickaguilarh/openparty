import { expect, expectInSync, test } from './fixtures.ts';

test('relay party: join, sync, chat and profiles', async ({ web, relay, person }) => {
  // The spaces matter: no encrypted text in base64 can contain these names by chance.
  const [ana, ben] = await Promise.all([person('Ana Secreta'), person('Ben Secreto')]);
  await ana.openVideo(`${web.url}/watch`);
  await ana.host();
  await ben.join(await ana.invite());
  await expect(ben.party.locator('#people li:not(.empty)')).toHaveCount(2);
  await expect(ben.party.locator('#people')).toContainText('Ana');
  await expect(ana.party.locator('#people')).toContainText('Ben');
  await ben.openSharedVideo();

  await ana.control('play');
  await expectInSync(ana, ben, false);
  await ben.control(300);
  await expectInSync(ana, ben, false, 300);
  await ben.control('pause');
  await expectInSync(ana, ben, true, 300);
  await ana.control(60);
  await expectInSync(ana, ben, true, 60);
  await ben.control('play');
  await expectInSync(ana, ben, false, 60);

  const attack = '<img src=x onerror="document.title=1">';
  await ben.party.getByLabel('Write a message').fill(attack);
  await ben.party.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(ana.party.locator('#chat')).toContainText(attack);
  await expect(ana.party.locator('#chat img')).toHaveCount(0);

  // Relays only help to connect: names, chat and addresses must never reach them.
  const seen = relay.received.join('\n');
  expect(seen.length).toBeGreaterThan(0);
  for (const secret of ['Ana Secreta', 'Ben Secreto', 'onerror', web.url, 'candidate:']) {
    expect(seen).not.toContain(secret);
  }
});

test('manual codes work without a relay', async ({ web, relay, person }) => {
  const [ana, ben] = await Promise.all([person('Ana'), person('Ben')]);
  await ana.openVideo(`${web.url}/watch`);
  await ana.host(true);
  await ana.party.getByRole('button', { name: 'Create a code' }).click();
  await expect(ana.party.locator('#manual-offer')).toHaveValue(/^op1o/);
  await ben.join(await ana.party.locator('#manual-offer').inputValue());
  await expect(ben.party.locator('#reply-code')).toHaveValue(/^op1a/);
  await ana.party
    .locator('#manual-answer')
    .fill(await ben.party.locator('#reply-code').inputValue());
  await ana.party.getByRole('button', { name: 'Connect' }).click();
  await expect(ben.party.locator('#people li:not(.empty)')).toHaveCount(2);
  await ben.openSharedVideo();
  await ana.control('play');
  await expectInSync(ana, ben, false);
  expect(relay.received).toEqual([]);
});
