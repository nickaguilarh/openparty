import type { Member } from '@openparty/p2p';
import { describe, expect, it } from 'vitest';
import { type Described, describePeople, describeStatus, hasFailed } from '../src/party/view.ts';

const member = (id: string, change: Partial<Member> = {}): Member => ({
  id,
  profile: { nickname: id, color: '#e8cfa6' },
  presence: 'ready',
  call: { inCall: false, mic: false, camera: false },
  connected: true,
  ...change,
});

const party = (change: Record<string, unknown> = {}, others: Record<string, unknown> = {}) =>
  ({
    mode: 'relay',
    blocked: false,
    page: { url: 'https://example.org/v', title: 'Film' },
    missingVideo: undefined,
    needsTab: false,
    offer: undefined,
    retries: { current: 0 },
    call: { status: { inCall: false, mic: false, camera: false } },
    ...others,
    party: {
      selfId: 'ana',
      hostId: 'ana',
      ready: true,
      members: [member('ana'), member('ben')],
      target: undefined,
      transport: { viaRelays: () => false },
      ...change,
    },
  }) as unknown as Described;

const target = { playback: { paused: false, positionMs: 0, rate: 1 }, waitingFor: [] };
const status = (described: Described, problem?: 'relay-failed' | 'connect-failed') =>
  describeStatus(described, problem, false);

describe('describeStatus', () => {
  it('says what matters most first', () => {
    const members = [member('ana')];
    const outside = { ready: false };
    expect(status(party({ members })).kind).toBe('alone');
    expect(status(party(outside)).kind).toBe('connecting');
    expect(status(party({ members }, { needsTab: true })).kind).toBe('noTab');
    expect(status(party({ target }, { blocked: true })).kind).toBe('blocked');
    expect(status(party(outside, { retries: { current: 2 } })).kind).toBe('retrying');
    expect(describeStatus(party(outside), undefined, true).kind).toBe('reply');
  });

  it('names who has not opened the video', () => {
    const members = [member('ana'), member('ben', { presence: 'no-video' })];
    expect(status(party({ members, target }))).toEqual({ kind: 'playing', notOpen: ['ben'] });
  });

  it('offers the page of our tab to a host without a video', () => {
    const offer = new URL('https://example.org/v');
    const described = party({}, { needsTab: true, offer });
    expect(status(described)).toEqual({ kind: 'noTab', site: 'example.org' });
  });

  it('fails only when there is no party left', () => {
    expect(status(party({ ready: false }), 'relay-failed').kind).toBe('failed');
    expect(hasFailed(party(), 'connect-failed')).toBe(false);
    // The host stays in their own party when one friend cannot connect.
    expect(hasFailed(party({ members: [member('ana')] }), 'connect-failed')).toBe(false);
    const retrying = party({ ready: false }, { retries: { current: 1 } });
    expect(hasFailed(retrying, 'relay-failed')).toBe(false);
  });
});

it('describes people without their pictures, which are sent apart', () => {
  const members = [
    member('ana', { profile: { nickname: 'Ana', color: '#e8cfa6', avatar: 'AAAA' } }),
    member('ben', { profile: { nickname: 'ANA', color: '#c6a6ff' } }),
  ];
  const [ana, ben] = describePeople(party({ members }), {
    links: new Map(),
    shown: ['ben'],
    speaking: new Set(['ben']),
    reactions: new Map(),
    soundOf: (id) => (id === 'ben' ? { volume: 0.5, muted: true } : undefined),
  });
  expect(ana).toMatchObject({ self: true, host: true, onCamera: false, duplicateName: true });
  expect(JSON.stringify(ana)).not.toContain('AAAA');
  const sound = { volume: 0.5, muted: true };
  expect(ben).toMatchObject({ onCamera: true, speaking: true, duplicateName: true, sound });
});
