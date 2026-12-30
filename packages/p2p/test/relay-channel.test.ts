import { createUserIdentity } from '@trystero-p2p/nostr';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startRelay } from '../../../tests/e2e/servers.ts';
import { RelayChannel, userIdOf } from '../src/relay-channel.ts';

let relay: Awaited<ReturnType<typeof startRelay>>;
const channels: RelayChannel[] = [];

beforeEach(async () => {
  relay = await startRelay();
});
afterEach(async () => {
  await Promise.all(channels.splice(0).map((channel) => channel.close()));
  relay.close();
});

async function member(password = 'a-shared-password', direct = () => false) {
  const identity = await createUserIdentity();
  const events = { onJoin: vi.fn(), onLeave: vi.fn(), onData: vi.fn(), isDirect: direct };
  const channel = new RelayChannel({
    room: 'a-room',
    password,
    identity,
    relayUrls: [relay.url],
    ...events,
  });
  channels.push(channel);
  return { channel, id: identity.userId, ...events };
}

const until = (check: () => void) => vi.waitFor(check, { timeout: 8000 });

describe('RelayChannel', () => {
  it('gives a public key the same ID Trystero does', async () => {
    const { userId, signPubJwk } = await createUserIdentity();
    expect(await userIdOf(signPubJwk.x ?? '', signPubJwk.y ?? '')).toBe(userId);
  });

  it('carries messages in order between people who ask for each other', async () => {
    const [ana, ben] = [await member(), await member()];
    ben.channel.seek();
    await until(() => expect(ben.onJoin).toHaveBeenCalledWith(ana.id));
    expect(ana.onJoin).toHaveBeenCalledWith(ben.id);

    for (const text of ['secret one', 'secret two']) ana.channel.send(text, [ben.id]);
    await until(() => expect(ben.onData).toHaveBeenCalledTimes(2));
    expect(ben.onData.mock.calls).toEqual([
      [ana.id, 'secret one'],
      [ana.id, 'secret two'],
    ]);
    expect(relay.received.join()).not.toContain('secret');

    await ben.channel.close();
    await until(() => expect(ana.onLeave).toHaveBeenCalledWith(ben.id));
  });

  it('says goodbye at once, and stays gone', async () => {
    const [ana, ben] = [await member(), await member()];
    ben.channel.seek();
    await until(() => expect(ana.onJoin).toHaveBeenCalled());
    await until(() => expect(ben.onJoin).toHaveBeenCalled());
    ben.channel.setLastWords('bye now');
    await new Promise((resolve) => setTimeout(resolve, 200));

    ben.channel.farewell();
    ben.channel.send('too late', [ana.id]);
    await until(() => expect(ana.onLeave).toHaveBeenCalledWith(ben.id));
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(ana.onData.mock.calls).toEqual([[ben.id, 'bye now']]);
    expect(ana.channel.peers).toEqual([]);
  });

  it('hears nothing from someone with another password', async () => {
    const [ana, eve] = [await member(), await member('a-different-password')];
    eve.channel.seek();
    await until(() => expect(relay.received.join()).toContain('"EVENT"'));
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(ana.onJoin).not.toHaveBeenCalled();
    expect(eve.onJoin).not.toHaveBeenCalled();
  });

  it('leaves alone someone who is already reached directly', async () => {
    const ana = await member('a-shared-password', () => true);
    const ben = await member();
    ben.channel.seek();
    await until(() => expect(relay.received.join()).toContain('"EVENT"'));
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(ana.onJoin).not.toHaveBeenCalled();
    expect(ben.onJoin).not.toHaveBeenCalled();
  });
});
