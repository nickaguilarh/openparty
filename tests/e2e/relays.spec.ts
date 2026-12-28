import { expect, expectInSync, Person, test } from './fixtures.ts';

/** Uses the default public relays and STUN server, with a throwaway room and fake names. */
test('connects through the real public relays @public', async ({ web }) => {
  const [ana, ben] = await Promise.all([
    Person.create('Test 1', undefined),
    Person.create('Test 2', undefined),
  ]);
  try {
    const hosts = new Set<string>();
    for (const { context } of [ana, ben]) {
      context.on('page', (page) =>
        page.on('websocket', (socket) => hosts.add(new URL(socket.url()).host)),
      );
      context.on('request', (request) => {
        const { protocol, host } = new URL(request.url());
        if (protocol.startsWith('http')) hosts.add(host);
      });
    }
    await ana.openVideo(`${web.url}/watch`);
    await ana.host();
    const invite = await ana.invite();
    const started = Date.now();
    await ben.join(invite);
    await expect(ben.party.locator('#people li:not(.empty)')).toHaveCount(2, { timeout: 45_000 });
    console.log(`joined in ${Date.now() - started} ms; contacted: ${[...hosts].join(', ')}`);
    await ben.openSharedVideo();
    await ana.control('play');
    await expectInSync(ana, ben, false);
  } finally {
    await Promise.all([ana.close(), ben.close()]);
  }
});
