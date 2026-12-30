import { expect, expectInSync, test } from './fixtures.ts';

/** Allowing only TURN routes, with no TURN server, leaves two browsers no route at all. */
const blockWebRtc = () => {
  const Real = RTCPeerConnection;
  window.RTCPeerConnection = class extends Real {
    constructor(configuration?: RTCConfiguration) {
      super({ ...configuration, iceTransportPolicy: 'relay' });
    }
  };
};

test('stays in sync through the relays when browsers cannot connect', async ({
  web,
  relay,
  person,
}) => {
  const [ana, ben] = await Promise.all([person('Ana Secreta'), person('Ben Secreto')]);
  for (const { context } of [ana, ben]) await context.addInitScript(blockWebRtc);
  await ana.openVideo(`${web.url}/watch`);
  await ana.host();
  await ben.join(await ana.invite());
  await expect(ben.party.locator('#people li:not(.empty)')).toHaveCount(2, { timeout: 30_000 });
  await expect(ana.party.locator('#people')).toContainText('Ben');
  await ben.openSharedVideo();

  await ana.control('play');
  await expectInSync(ana, ben, false);
  await ben.control(300);
  await expectInSync(ana, ben, false, 300);
  await ben.control('pause');
  await expectInSync(ana, ben, true, 300);

  await ben.party.getByLabel('Write a message').fill('hola desde lejos');
  await ben.party.getByRole('button', { name: 'Send' }).click();
  await expect(ana.party.locator('#chat')).toContainText('hola desde lejos');

  // The seat says it at all times, and a press explains it.
  await expect(ana.party.locator('#people')).toContainText('No camera');
  await ana.party.getByRole('button', { name: 'Ben Secreto: no camera or voice' }).click();
  await expect(ana.party.locator('.link-detail')).toContainText('Connected through relays');
  await expect(ana.party.locator('.link-detail')).toBeInViewport({ ratio: 1 });
  await ana.party.screenshot({ path: 'test-results/relay-detail.png' });
  await ana.party.locator('.link-detail').click();

  // The notice waits for the call, where it matters.
  await expect(ana.party.locator('#relay-note')).toBeHidden();
  await ana.party.getByRole('button', { name: 'Join call' }).click();
  await expect(ana.party.locator('#relay-note')).toContainText('Ben Secreto can’t see or hear you');
  await expect(ana.party.locator('#people')).toContainText('Can’t hear you');
  await ana.party.screenshot({ path: 'test-results/relay-note.png' });
  await ana.party.getByRole('button', { name: 'How to fix it' }).click();
  await expect(ana.party.locator('#turn-url')).toBeVisible();
  await ana.party.locator('#settings-close').click();

  await ana.party.getByRole('button', { name: 'Settings' }).click();
  await ana.party.locator('#connection summary').click();
  await expect(ana.party.locator('#connection-log')).toContainText('through the relays');

  const seen = relay.received.join('\n');
  for (const secret of ['Ana Secreta', 'Ben Secreto', 'hola desde lejos', web.url]) {
    expect(seen).not.toContain(secret);
  }

  await ben.party.getByRole('button', { name: 'Leave' }).click();
  await expect(ana.party.locator('#people li:not(.empty)')).toHaveCount(1);
});

test('someone on the relays who closes their window leaves at once', async ({ web, person }) => {
  const [ana, ben] = await Promise.all([person('Ana'), person('Ben')]);
  for (const { context } of [ana, ben]) await context.addInitScript(blockWebRtc);
  await ana.openVideo(`${web.url}/watch`);
  await ana.host();
  await ben.join(await ana.invite());
  await expect(ana.party.locator('#people li:not(.empty)')).toHaveCount(2, { timeout: 30_000 });
  await expect(ben.party.locator('#people li:not(.empty)')).toHaveCount(2);

  await ben.party.close({ runBeforeUnload: true });
  await expect(ana.party.locator('#people li:not(.empty)')).toHaveCount(1, { timeout: 10_000 });
});

test('the invite lends the TURN server of the host', async ({ web, person }) => {
  const [ana, ben] = await Promise.all([person('Ana'), person('Ben')]);
  await ana.openVideo(`${web.url}/watch`);
  await ana.openPartyWindow();
  await ana.party.evaluate(async () => {
    const { settings } = await chrome.storage.local.get('settings');
    const turn = { url: 'turn:turn.invalid:3478', username: 'u', credential: 'p' };
    await chrome.storage.local.set({ settings: { ...(settings as object), turn } });
  });
  await ana.party.getByRole('button', { name: 'Start party' }).click();
  await expect(ana.party.locator('body')).toHaveAttribute('data-ready', 'true');
  await ben.join(await ana.invite());
  await expect(ben.party.locator('#people li:not(.empty)')).toHaveCount(2);

  await ben.party.getByRole('button', { name: 'Settings' }).click();
  await ben.party.locator('#connection summary').click();
  await expect(ben.party.locator('#connection-log')).toContainText('turn:turn.invalid:3478');
  // Lent for this party only: it is not saved as the guest's own.
  await expect(ben.party.locator('#turn-url')).toHaveValue('');
});
