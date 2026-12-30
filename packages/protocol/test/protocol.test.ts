import { describe, expect, it } from 'vitest';
import {
  Clock,
  decodeInvite,
  decodeMessage,
  encodeInvite,
  encodeMessage,
  MAX_MESSAGE_BYTES,
  randomToken,
} from '../src/index.ts';

const webp = (size: number) => `UklGR${'A'.repeat(size)}`;

describe('messages', () => {
  it('round-trips a valid message', () => {
    const message = {
      type: 'control' as const,
      playback: { paused: true, positionMs: 1234, rate: 1 },
    };
    expect(decodeMessage(encodeMessage(message))).toEqual(message);
  });

  it.each([
    ['not a string', { type: 'bye' }],
    ['broken JSON', '{'],
    ['unknown type', '{"type":"eval"}'],
    ['negative position', '{"type":"control","playback":{"paused":true,"positionMs":-1,"rate":1}}'],
    ['huge rate', '{"type":"control","playback":{"paused":true,"positionMs":1,"rate":99}}'],
    ['script URL', '{"type":"video","video":{"url":"javascript:alert(1)","title":"x"}}'],
    ['blank chat', '{"type":"chat","id":"12345678","text":"   "}'],
    ['oversized message', JSON.stringify({ type: 'bye', pad: 'x'.repeat(MAX_MESSAGE_BYTES) })],
  ])('rejects %s', (_name, data) => {
    expect(decodeMessage(data)).toBeUndefined();
  });

  it('keeps HTML as plain text and strips direction overrides', () => {
    const decoded = decodeMessage(
      JSON.stringify({ type: 'chat', id: '12345678', text: '<img src=x onerror=1>\u202e' }),
    );
    expect(decoded).toMatchObject({ text: '<img src=x onerror=1>' });
  });

  it('accepts WebP avatars only, up to the limit', () => {
    const profile = (avatar: string) =>
      decodeMessage(
        JSON.stringify({ type: 'profile', profile: { nickname: 'Ana', color: '#aabbcc', avatar } }),
      );
    expect(profile(webp(20_000))).toBeDefined();
    expect(profile(webp(60_000))).toBeUndefined();
    expect(profile(btoa('<svg onload=alert(1)>'))).toBeUndefined();
    expect(profile('data:image/svg+xml;base64,AAAA')).toBeUndefined();
  });
});

describe('invites', () => {
  const relay = {
    kind: 'relay' as const,
    room: randomToken(),
    password: randomToken(),
    hostId: 'host-1',
  };

  it('round-trips a code and a link, ignoring line breaks', async () => {
    const code = await encodeInvite(relay);
    expect(await decodeInvite(code)).toEqual(relay);
    expect(await decodeInvite(`https://example.org/join/#${code}`)).toEqual(relay);
    expect(await decodeInvite(`${code.slice(0, 20)}\n ${code.slice(20)}`)).toEqual(relay);
  });

  it('lends a TURN server in a part that older versions ignore', async () => {
    const turn = { url: 'turns:turn.example:443?transport=tcp', username: 'u', credential: 'p' };
    const code = await encodeInvite({ ...relay, turn });
    expect(await decodeInvite(code)).toEqual({ ...relay, turn });
    expect(code.startsWith(`${await encodeInvite(relay)}.`)).toBe(true);
  });

  it('keeps the invite when the TURN server in it cannot be read', async () => {
    const code = await encodeInvite(relay);
    expect(await decodeInvite(`${code}.AAAA`)).toEqual(relay);
    const bad = { url: 'turn:??', username: 'u', credential: 'p' };
    expect(await decodeInvite(await encodeInvite({ ...relay, turn: bad }))).toEqual(relay);
  });

  it('round-trips a manual code', async () => {
    const offer = {
      kind: 'offer' as const,
      codeId: randomToken(),
      from: randomToken(),
      sdp: 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\n',
    };
    expect(await decodeInvite(await encodeInvite(offer))).toEqual(offer);
  });

  it.each(['', 'hello', 'op1r.', 'op1r.!!!', 'op9x.AAAA'])('rejects %j', async (code) => {
    expect(await decodeInvite(code)).toBeUndefined();
  });

  it('refuses codes that expand too much', async () => {
    const bomb = await encodeInvite({ ...relay, hostId: 'x'.repeat(5_000_000) });
    expect(bomb.length).toBeLessThan(40_000);
    expect(await decodeInvite(bomb)).toBeUndefined();
  });
});

describe('clock', () => {
  it('finds the offset despite slow replies', () => {
    const clock = new Clock();
    const offset = 90_000;
    for (const [out, back] of [
      [20, 20],
      [25, 22],
      [20, 900],
      [21, 20],
      [700, 20],
    ] as const) {
      clock.addSample(1000, 1000 + out + offset, 1000 + out + back);
    }
    expect(clock.ready).toBe(true);
    expect(Math.abs(clock.offsetMs - offset)).toBeLessThan(5);
  });
});
