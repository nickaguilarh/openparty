import { encodeMessage, type Message, type Profile } from '@openparty/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  Call,
  encodingFor,
  nextQuality,
  Party,
  type PeerId,
  positionAt,
  Transport,
} from '../src/index.ts';

/** An in-memory network where any pair of peers can be connected or cut. */
class Network {
  nodes = new Map<PeerId, FakeTransport>();
  add(id: PeerId): FakeTransport {
    const node = new FakeTransport(id, this);
    this.nodes.set(id, node);
    return node;
  }
  connect(a: PeerId, b: PeerId): void {
    const [x, y] = [this.get(a), this.get(b)];
    if (x.links.has(b)) return;
    x.links.add(b);
    y.links.add(a);
    x.fire('join', b);
    y.fire('join', a);
  }
  cut(a: PeerId, b: PeerId): void {
    const [x, y] = [this.get(a), this.get(b)];
    if (!x.links.delete(b)) return;
    y.links.delete(a);
    x.fire('leave', b);
    y.fire('leave', a);
  }
  get(id: PeerId): FakeTransport {
    const node = this.nodes.get(id);
    if (!node) throw new Error(id);
    return node;
  }
}

class FakeTransport extends Transport {
  links = new Set<PeerId>();
  hears = true;
  sent: string[] = [];
  constructor(
    readonly selfId: PeerId,
    private readonly network: Network,
  ) {
    super();
  }
  get peers() {
    return [...this.links];
  }
  override get listening() {
    return this.hears;
  }
  fire(event: 'join' | 'leave', peer: PeerId) {
    this.emit(event, peer);
  }
  receive(from: PeerId, data: unknown) {
    this.emit('message', { from, data });
  }
  send(data: string, to?: PeerId) {
    this.sent.push(data);
    for (const id of to ? [to] : this.peers) {
      if (this.links.has(id)) {
        queueMicrotask(() => {
          if (this.links.has(id)) this.network.get(id).receive(this.selfId, data);
        });
      }
    }
  }
  shared: string[] = [];
  share(stream: MediaStream, peer: PeerId) {
    this.shared.push(`${stream.id}>${peer}`);
  }
  unshare(stream: MediaStream, peer: PeerId) {
    this.shared = this.shared.filter((entry) => entry !== `${stream.id}>${peer}`);
  }
  connection() {
    return undefined;
  }
  drop(peer: PeerId) {
    this.network.cut(this.selfId, peer);
  }
  async close() {
    for (const peer of this.peers) this.network.cut(this.selfId, peer);
  }
}

const profile = (nickname: string): Profile => ({ nickname, color: '#336699' });
const settle = (ms = 1000) => vi.advanceTimersByTimeAsync(ms);
const playing = (positionMs: number) => ({ paused: false, positionMs, rate: 1 });

let network: Network;
const party = (id: PeerId, hostId?: PeerId, skewMs = 0) =>
  new Party({
    transport: network.add(id),
    profile: profile(id),
    now: () => Date.now() + skewMs,
    ...(hostId ? { hostId } : {}),
  });

async function trio() {
  const a = party('a');
  const b = party('b', 'a');
  const c = party('c', 'a');
  network.connect('a', 'b');
  await settle();
  network.connect('a', 'c');
  network.connect('b', 'c');
  await settle();
  return { a, b, c };
}
const forge = (to: PeerId, from: PeerId, message: Message) =>
  network.get(to).receive(from, encodeMessage(message));

beforeEach(() => {
  vi.useFakeTimers({ now: 1_800_000_000_000 });
  network = new Network();
});
afterEach(() => vi.useRealTimers());

describe('joining', () => {
  it('shares members, profiles, video and playback with late joiners', async () => {
    const a = party('a');
    a.setVideo({ url: 'https://example.org/v', title: 'Film' });
    a.setPlayback(playing(60_000));
    await settle(3000);
    const b = party('b', 'a');
    network.connect('a', 'b');
    await settle();
    expect(b.members.map((m) => m.profile?.nickname)).toEqual(['a', 'b']);
    expect(b.video?.title).toBe('Film');
    const target = b.target;
    if (!target) throw new Error('no target');
    expect(positionAt(target, Date.now())).toBeCloseTo(64_000, -2);
  });

  it('corrects for computers with different clocks', async () => {
    const a = party('a', undefined, 45_000);
    const b = party('b', 'a', -20_000);
    network.connect('a', 'b');
    await settle();
    a.setPlayback(playing(10_000));
    await settle(2000);
    if (!b.target) throw new Error('no target');
    expect(positionAt(b.target, Date.now() - 20_000)).toBeCloseTo(12_000, -2);
  });
});

describe('control', () => {
  it('lets guests control playback until the host restricts it', async () => {
    const { a, b, c } = await trio();
    b.setPlayback(playing(5000));
    await settle(100);
    expect(a.target?.by).toBe('b');
    expect(c.target?.playback.positionMs).toBe(5000);
    a.setControl('host');
    await settle(100);
    expect(b.canControl).toBe(false);
    forge('a', 'b', { type: 'control', playback: playing(99_000) });
    await settle(100);
    expect(a.target?.playback.positionMs).toBe(5000);
  });

  it('ignores host-only messages from guests', async () => {
    const { b } = await trio();
    const video = { url: 'https://evil.example/', title: 'x' };
    forge('b', 'c', { type: 'video', video });
    forge('b', 'c', { type: 'removed', peer: 'b' });
    forge('b', 'c', { type: 'roster', term: 99, members: ['c', 'b'], control: 'host' });
    forge('b', 'c', { type: 'rekey', room: 'r'.repeat(20), password: 'p'.repeat(20) });
    const events: string[] = [];
    b.on('ended', () => events.push('ended'));
    b.on('rekey', () => events.push('rekey'));
    await settle();
    expect(b.video).toBeUndefined();
    expect(b.hostId).toBe('a');
    expect(events).toEqual([]);
  });

  it('does not let a guest take over while the host is connected', async () => {
    const { a, b } = await trio();
    forge('a', 'c', { type: 'roster', term: 99, members: ['c', 'a', 'b'], control: 'everyone' });
    await settle();
    expect(a.isHost).toBe(true);
    expect(b.hostId).toBe('a');
  });

  it('limits floods', async () => {
    const { b } = await trio();
    for (let i = 0; i < 500; i++) {
      forge('b', 'c', { type: 'chat', id: `message-${i}`, text: 'spam' });
    }
    expect(b.chat.length).toBeLessThanOrEqual(10);
  });
});

describe('waiting', () => {
  it('holds during an ad and resumes from the same place', async () => {
    const { a, b, c } = await trio();
    for (const p of [a, b, c]) p.setPresence('ready');
    a.setPlayback(playing(0));
    await settle(2000);
    c.setPresence('ad');
    await settle(10_000);
    expect(b.target?.waitingFor).toEqual(['c']);
    if (!b.target) throw new Error('no target');
    expect(positionAt(b.target, Date.now())).toBeCloseTo(2000, -2);
    c.setPresence('ready');
    await settle(1000);
    expect(b.target.waitingFor).toEqual([]);
    expect(positionAt(b.target, Date.now())).toBeCloseTo(3000, -2);
  });

  it('can continue without the person who is not ready', async () => {
    const { a, b, c } = await trio();
    a.setPlayback(playing(0));
    c.setPresence('ad');
    await settle(100);
    b.continueAnyway();
    await settle(100);
    expect(a.target?.waitingFor).toEqual([]);
  });
});

describe('host leaving', () => {
  it('passes the party to the longest-connected guest without losing the position', async () => {
    const { a, b, c } = await trio();
    a.setPlayback(playing(0));
    await settle(5000);
    void a.leave();
    await settle(1000);
    expect(b.isHost).toBe(true);
    expect(c.hostId).toBe('b');
    if (!c.target) throw new Error('no target');
    expect(positionAt(c.target, Date.now())).toBeCloseTo(6000, -2);
    c.setPlayback(playing(70_000));
    await settle(100);
    expect(b.target?.playback.positionMs).toBe(70_000);
  });

  it('follows the new host when it noticed first that the old one left', async () => {
    const { b, c } = await trio();
    // The host's computer goes silent, and each guest finds out in their own time.
    network.get('a').links.clear();
    const notice = (id: PeerId) => {
      network.get(id).links.delete('a');
      network.get(id).fire('leave', 'a');
    };
    notice('b');
    await settle();
    expect(b.isHost).toBe(true);
    expect(c.hostId).toBe('a');
    notice('c');
    await settle();
    expect(c.hostId).toBe('b');
    c.setPlayback(playing(70_000));
    await settle(100);
    expect(b.target?.playback.positionMs).toBe(70_000);
  });

  it('keeps the original host after a short disconnection between two people', async () => {
    const a = party('a');
    const b = party('b', 'a');
    network.connect('a', 'b');
    await settle();
    network.cut('a', 'b');
    await settle(20_000);
    expect(b.isHost).toBe(true);
    network.connect('a', 'b');
    await settle();
    expect(a.isHost).toBe(true);
    expect(b.hostId).toBe('a');
    expect(a.members).toHaveLength(2);
  });

  it('makes a host who was cut off rejoin the group as a guest', async () => {
    const { a, b, c } = await trio();
    network.cut('a', 'b');
    network.cut('a', 'c');
    await settle();
    expect(b.isHost).toBe(true);
    network.connect('a', 'b');
    network.connect('a', 'c');
    await settle();
    expect(a.hostId).toBe('b');
    expect(c.hostId).toBe('b');
    expect(b.members.map((m) => m.id).sort()).toEqual(['a', 'b', 'c']);
  });
});

/** Returns with the old invite, whose host 'z' is a past identity of someone. */
const returning = (id: PeerId) => party(id, 'z');
const hostsOf = (...parties: Party[]) => parties.map((each) => each.hostId);

describe('coming back after everyone left', () => {
  it('makes someone alone the host, who can then share and be joined', async () => {
    const b = returning('b');
    await settle(14_000);
    expect(b.ready).toBe(false);
    await settle(2000);
    expect(b.isHost).toBe(true);
    b.setVideo({ url: 'https://example.org/v', title: 'Film' });
    b.setPlayback(playing(60_000));
    const c = returning('c');
    network.connect('b', 'c');
    await settle(3000);
    expect(hostsOf(b, c)).toEqual(['b', 'b']);
    expect(c.video?.title).toBe('Film');
    c.setPlayback(playing(70_000));
    await settle(100);
    expect(b.target?.playback.positionMs).toBe(70_000);
  });

  it('does not take silence for an empty party without a way to hear', async () => {
    const b = returning('b');
    network.get('b').hears = false;
    await settle(120_000);
    expect(b.ready).toBe(false);
    network.get('b').hears = true;
    await settle(10_000);
    expect(b.ready).toBe(false);
    await settle(6000);
    expect(b.isHost).toBe(true);
  });

  it('starts the wait again with each new connection', async () => {
    const b = returning('b');
    await settle(12_000);
    network.nodes.delete('b');
    await b.reconnect(() => network.add('b'));
    await settle(12_000);
    expect(b.ready).toBe(false);
    await settle(4000);
    expect(b.isHost).toBe(true);
  });

  it('follows whoever waited longest', async () => {
    const c = returning('c');
    await settle(5000);
    const b = returning('b');
    network.connect('b', 'c');
    await settle(12_000);
    expect(hostsOf(b, c)).toEqual(['c', 'c']);
    expect(b.members).toHaveLength(2);
  });

  it('settles on the lower ID when two decide at the same moment', async () => {
    const [b, c] = [returning('b'), returning('c')];
    network.connect('b', 'c');
    await settle(17_000);
    expect(hostsOf(b, c)).toEqual(['b', 'b']);
  });

  it('settles on one host when two were alone and meet later', async () => {
    const [b, c] = [returning('b'), returning('c')];
    await settle(20_000);
    expect(hostsOf(b, c)).toEqual(['b', 'c']);
    network.connect('b', 'c');
    await settle(4000);
    expect(hostsOf(b, c)).toEqual(['b', 'b']);
    expect(b.members).toHaveLength(2);
  });

  it('prefers a party with people over a lower ID alone', async () => {
    const [c, d] = [returning('c'), returning('d')];
    network.connect('c', 'd');
    await settle(17_000);
    c.setPlayback(playing(60_000));
    const b = returning('b');
    await settle(17_000);
    expect(b.isHost).toBe(true);
    network.connect('b', 'c');
    network.connect('b', 'd');
    await settle(4000);
    expect(hostsOf(b, c, d)).toEqual(['c', 'c', 'c']);
    if (!b.target) throw new Error('no target');
    expect(positionAt(b.target, Date.now())).toBeCloseTo(81_000, -2);
  });

  it.each([
    ['b', 'c', 'd'],
    ['d', 'c', 'b'],
    ['c', 'b', 'd'],
    ['b', 'd', 'c'],
  ])('settles with three when %s and %s connect last', async (x, y, middle) => {
    const three = [x, y, middle].map(returning);
    network.connect(x, middle);
    await settle(3000);
    network.connect(y, middle);
    await settle(20_000);
    network.connect(x, y);
    await settle(8000);
    const [host] = hostsOf(...three);
    expect(hostsOf(...three)).toEqual([host, host, host]);
    expect(three.filter((each) => each.isHost)).toHaveLength(1);
    for (const each of three) expect(each.members).toHaveLength(3);
  });

  it('merges two restarted parties, with their guests', async () => {
    const [b, c, d, e] = ['b', 'c', 'd', 'e'].map(returning) as [Party, Party, Party, Party];
    network.connect('b', 'c');
    network.connect('d', 'e');
    await settle(20_000);
    expect(hostsOf(b, c, d, e)).toEqual(['b', 'b', 'd', 'd']);
    for (const [x, y] of ['ce', 'cd', 'be', 'bd']) network.connect(x as string, y as string);
    await settle(8000);
    expect(hostsOf(b, c, d, e)).toEqual(['b', 'b', 'b', 'b']);
    for (const each of [b, c, d, e]) expect(each.members).toHaveLength(4);
  });

  it('yields to the real host after a slow connection, and brings the guests', async () => {
    const z = party('z');
    z.setVideo({ url: 'https://example.org/real', title: 'Real' });
    z.setPlayback(playing(0));
    const [b, c] = [returning('b'), returning('c')];
    network.connect('b', 'c');
    await settle(20_000);
    expect(hostsOf(b, c)).toEqual(['b', 'b']);
    b.setVideo({ url: 'https://example.org/other', title: 'Other' });
    for (let i = 0; i < 5; i++) b.setPlayback(playing(i));
    await settle();
    network.connect('z', 'b');
    await settle();
    network.connect('z', 'c');
    await settle();
    expect(hostsOf(z, b, c)).toEqual(['z', 'z', 'z']);
    for (const guest of [b, c]) {
      expect(guest.video?.title).toBe('Real');
      expect(guest.target?.playback).toEqual(playing(0));
    }
  });

  it('brings a guest who already knew the real host, and all they missed', async () => {
    const z = party('z');
    z.setVideo({ url: 'https://example.org/real', title: 'Real' });
    const [b, c] = [returning('b'), returning('c')];
    network.connect('b', 'c');
    await settle(20_000);
    network.connect('z', 'c');
    await settle();
    expect(c.hostId).toBe('z');
    network.connect('z', 'b');
    await settle(3000);
    expect(hostsOf(z, b, c)).toEqual(['z', 'z', 'z']);
    expect(b.video?.title).toBe('Real');
    expect(z.members).toHaveLength(3);
  });

  it('gives the party back to a host who lost the connection', async () => {
    const z = party('z');
    const y = returning('y');
    network.connect('z', 'y');
    await settle();
    void y.leave();
    await settle();
    const [b, c] = [returning('b'), returning('c')];
    network.connect('b', 'c');
    await settle(60_000);
    network.connect('z', 'b');
    network.connect('z', 'c');
    await settle(4000);
    expect(hostsOf(z, b, c)).toEqual(['z', 'z', 'z']);
  });

  it('yields to a guest who had stayed as the host', async () => {
    const z = party('z');
    const y = returning('y');
    network.connect('z', 'y');
    await settle();
    void z.leave();
    await settle(20_000);
    expect(y.isHost).toBe(true);
    const b = returning('b');
    await settle(20_000);
    expect(b.isHost).toBe(true);
    network.connect('y', 'b');
    await settle(4000);
    expect(hostsOf(y, b)).toEqual(['y', 'y']);
  });

  it('follows a real host when the one it was handed to is out of reach', async () => {
    const [b, c] = [returning('b'), returning('c')];
    network.connect('b', 'c');
    await settle(20_000);
    party('y');
    network.connect('y', 'c');
    await settle();
    expect(c.hostId).toBe('b');
    forge('c', 'b', { type: 'roster', term: 1, members: ['a', 'b', 'c'], control: 'everyone' });
    forge('c', 'y', { type: 'roster', term: 2, members: ['y', 'c'], control: 'everyone' });
    await settle();
    expect(hostsOf(b, c)).toEqual(['b', 'y']);
  });

  it('lets in someone who arrived before the last guest became the host', async () => {
    const z = party('z');
    const y = returning('y');
    network.connect('z', 'y');
    await settle();
    network.cut('z', 'y');
    await settle(5000);
    const b = returning('b');
    network.connect('y', 'b');
    await settle(12_000);
    expect(z.isHost).toBe(true);
    expect(hostsOf(y, b)).toEqual(['y', 'y']);
  });

  it('never names someone in its roster before they could show they are the host', async () => {
    // Version 0.2.1 yields to any roster that names it once it was cut off.
    const b = returning('b');
    await settle(16_000);
    network.add('old');
    network.connect('b', 'old');
    forge('b', 'old', { type: 'hello', version: 1 });
    await settle(1000);
    forge('b', 'old', { type: 'roster', term: 2, members: ['old', 'b'], control: 'everyone' });
    await settle(5000);
    expect(b.hostId).toBe('old');
    const asHost = network.get('b').sent.filter((data) => data.includes('"members":["b"'));
    expect(asHost).toHaveLength(1);
    expect(asHost.join()).not.toContain('old');
  });

  it('counts version 0.2.1 as a guest', async () => {
    returning('b');
    network.add('old');
    network.connect('b', 'old');
    forge('b', 'old', { type: 'hello', version: 1 });
    await settle(16_000);
    forge('b', 'old', { type: 'ping', sentMs: Date.now() });
    await settle(100);
    const [roster] = network
      .get('b')
      .sent.filter((data) => data.includes('"roster"'))
      .slice(-1);
    expect(JSON.parse(roster ?? '')).toMatchObject({ term: 1, members: ['b', 'old'] });
  });

  it('leaves a guest in charge when the restarted host leaves too', async () => {
    const [b, c, d] = ['b', 'c', 'd'].map(returning) as [Party, Party, Party];
    network.connect('b', 'c');
    network.connect('b', 'd');
    network.connect('c', 'd');
    await settle(20_000);
    b.setPlayback(playing(0));
    await settle(1000);
    void b.leave();
    await settle(1000);
    expect(hostsOf(c, d)).toEqual([c.hostId, c.hostId]);
    expect([c, d].filter((each) => each.isHost)).toHaveLength(1);
    expect(d.target?.playback.paused).toBe(false);
  });

  it('is not taken over by one of its guests', async () => {
    const [b, c] = [returning('b'), returning('c')];
    network.connect('b', 'c');
    await settle(20_000);
    forge('b', 'c', { type: 'roster', term: 99, members: ['c', 'b'], control: 'host' });
    await settle();
    expect(hostsOf(b, c)).toEqual(['b', 'b']);
  });

  it('is the only host of a new private room', async () => {
    const [b, c] = ['b', 'c', 'd'].map(returning) as [Party, Party];
    network.connect('b', 'c');
    network.connect('b', 'd');
    network.connect('c', 'd');
    await settle(20_000);
    b.setPlayback(playing(0));
    b.remove('d', true);
    await settle();
    expect(c.target?.playback).toEqual(playing(0));
    // The new invite names b, so a newcomer knows them as the original host.
    const a = party('a', 'b');
    await settle(20_000);
    expect(a.isHost).toBe(true);
    network.connect('a', 'b');
    await settle(4000);
    expect(hostsOf(a, b, c)).toEqual(['b', 'b', 'b']);
  });
});

describe('removing a guest', () => {
  it('disconnects them everywhere and moves the rest to a new room', async () => {
    const { a, b, c } = await trio();
    let ended = '';
    const rekeyed: string[] = [];
    c.on('ended', (reason) => {
      ended = reason;
    });
    a.on('rekey', () => rekeyed.push('a'));
    b.on('rekey', () => rekeyed.push('b'));
    c.on('rekey', () => rekeyed.push('c'));
    a.remove('c', true);
    await settle();
    expect(ended).toBe('removed');
    expect(rekeyed.sort()).toEqual(['a', 'b']);
    expect(network.get('b').links.has('c')).toBe(false);
    expect(network.get('c').sent.join()).not.toContain('rekey');
  });
});

describe('privacy', () => {
  it('forgets profiles and chat when leaving', async () => {
    const { b } = await trio();
    b.sendChat('hi');
    void b.leave();
    await settle();
    expect(b.chat).toEqual([]);
    expect(b.members.filter((m) => m.id !== 'b').every((m) => !m.profile)).toBe(true);
  });
});

describe('call quality', () => {
  it('drops quickly and recovers slowly', () => {
    expect(nextQuality(0, 0.2, 0)).toBe(1);
    expect(nextQuality(4, 0.2, 0)).toBe(4);
    expect(nextQuality(2, 0, 1)).toBe(2);
    expect(nextQuality(2, 0, 4)).toBe(1);
  });

  it('sends 720p only to a small call, from a camera that has it', () => {
    expect(encodingFor(0, 2, 720)).toEqual({ maxBitrate: 1_500_000, scale: 1, active: true });
    expect(encodingFor(0, 3, 720)).toEqual({ maxBitrate: 600_000, scale: 2, active: true });
    expect(encodingFor(0, 1, 360)).toEqual({ maxBitrate: 600_000, scale: 1, active: true });
  });

  it('keeps the smaller sizes the same whatever the camera gives', () => {
    for (const lines of [360, 720]) {
      expect(encodingFor(2, 1, lines).scale).toBe((1.5 * lines) / 360);
      expect(encodingFor(4, 1, lines).active).toBe(false);
    }
  });
});

describe('calls', () => {
  /** A stand-in for the browser's camera and microphone. */
  const stubDevices = () => {
    const tracks: { kind: string; enabled: boolean; stopped: boolean }[] = [];
    const getUserMedia = async ({ video }: MediaStreamConstraints) => {
      const kind = video ? 'video' : 'audio';
      const track = {
        kind,
        enabled: true,
        stopped: false,
        stop: () => {
          track.stopped = true;
        },
      };
      tracks.push(track);
      return {
        id: kind,
        getTracks: () => [track],
        getAudioTracks: () => (video ? [] : [track]),
        getVideoTracks: () => (video ? [track] : []),
      };
    };
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
    return tracks;
  };
  afterEach(() => vi.unstubAllGlobals());

  it('sends media only to people in the call, and releases devices on leaving', async () => {
    const tracks = stubDevices();
    const { a, b } = await trio();
    const [callA, callB] = [new Call(a), new Call(b)];
    await callA.join();
    await callA.setCamera(true);
    await settle();
    expect(network.get('a').shared).toEqual([]);
    await callB.join();
    await settle();
    expect(network.get('a').shared.sort()).toEqual(['audio>b', 'video>b']);
    callA.setMuted(true);
    expect(tracks[0]?.enabled).toBe(false);
    callA.leave();
    expect(network.get('a').shared).toEqual([]);
    expect(tracks.slice(0, 2).every((track) => track.stopped)).toBe(true);
    callA.close();
    callB.close();
  });

  it('captures 720p only while the call is small', async () => {
    const asked: unknown[] = [];
    const track = {
      stop: () => {},
      getSettings: () => ({}),
      applyConstraints: async (size: MediaTrackConstraints) => {
        asked.push(size.height);
      },
    };
    const stream = {
      getTracks: () => [track],
      getAudioTracks: () => [track],
      getVideoTracks: () => [track],
    };
    const getUserMedia = async ({ video }: MediaStreamConstraints) => {
      if (video) asked.push((video as MediaTrackConstraints).height);
      return stream;
    };
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
    const a = party('a');
    const status = { inCall: true, mic: true, camera: false };
    const guests = [];
    for (const id of ['b', 'c']) {
      const guest = party(id, 'a');
      network.connect('a', id);
      await settle();
      guest.setCall(status);
      guests.push(guest);
    }
    const call = new Call(a);
    await call.join();
    await call.setCamera(true);
    await settle();
    expect(asked).toEqual([{ ideal: 720 }]);
    const third = party('d', 'a');
    network.connect('a', 'd');
    await settle();
    third.setCall(status);
    await settle();
    expect(asked).toEqual([{ ideal: 720 }, { ideal: 360 }]);
    third.setCall({ ...status, inCall: false });
    await settle();
    expect(asked).toEqual([{ ideal: 720 }, { ideal: 360 }, { ideal: 720 }]);
    call.close();
  });

  it('lets more than four people show a camera', async () => {
    const tracks = stubDevices();
    const a = party('a');
    const status = { inCall: true, mic: true, camera: true };
    for (const id of ['b', 'c', 'd', 'e']) {
      const guest = party(id, 'a');
      network.connect('a', id);
      await settle();
      guest.setCall(status);
    }
    await settle();
    const call = new Call(a);
    await call.join();
    await call.setCamera(true);
    expect(tracks.filter((track) => track.kind === 'video')).toHaveLength(1);
    call.close();
  });
});

describe('reactions', () => {
  it('reaches everyone, and a held key is cut short', async () => {
    const { a, b, c } = await trio();
    const seen: string[] = [];
    c.on('reaction', ({ from, emoji }) => seen.push(`${from}${emoji}`));
    for (let i = 0; i < 20; i++) b.sendReaction('🔥');
    await settle();
    expect(seen).toEqual(Array(6).fill('b🔥'));
    expect(a.chat).toEqual([]);
  });

  it('ignores strangers and anything that is not one of the six', async () => {
    const { a } = await trio();
    const seen: string[] = [];
    a.on('reaction', ({ emoji }) => seen.push(emoji));
    forge('a', 'stranger', { type: 'reaction', emoji: '😂' });
    network.get('a').receive('b', JSON.stringify({ type: 'reaction', emoji: 'BOO' }));
    await settle();
    expect(seen).toEqual([]);
  });
});
