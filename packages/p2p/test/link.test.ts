import { describe, expect, it } from 'vitest';
import { linkLevel, readLink } from '../src/link.ts';

const pair = { id: 'p', type: 'candidate-pair', currentRoundTripTime: 0.048 };
const transport = { id: 't', type: 'transport', selectedCandidatePairId: 'p' };
const video = (lost: number, received: number, frames: number) => ({
  id: 'v',
  type: 'inbound-rtp',
  kind: 'video',
  packetsLost: lost,
  packetsReceived: received,
  framesDecoded: frames,
  frameHeight: 480,
});

describe('readLink', () => {
  it('reads the delay and the picture from the pair in use', () => {
    expect(readLink([transport, pair, video(0, 100, 50)]).link).toEqual({
      rttMs: 48,
      loss: 0,
      height: 480,
    });
  });

  it('counts only what was lost since the last reading', () => {
    const { totals } = readLink([transport, pair, video(50, 100, 50)]);
    const { link } = readLink([transport, pair, video(60, 190, 90)], totals);
    expect(link?.loss).toBeCloseTo(0.1);
  });

  it('drops the size of a picture that stopped arriving', () => {
    const { totals } = readLink([transport, pair, video(0, 100, 50)]);
    expect(readLink([transport, pair, video(0, 120, 50)], totals).link?.height).toBeUndefined();
  });

  it('finds the pair where the browser names none, and waits for a delay', () => {
    const nominated = { ...pair, nominated: true, state: 'succeeded' };
    expect(readLink([nominated]).link?.rttMs).toBe(48);
    expect(readLink([transport]).link).toBeUndefined();
  });

  it('tells a direct connection from one through a TURN server', () => {
    const ends = { ...pair, localCandidateId: 'l', remoteCandidateId: 'r' };
    const route = (local: string, remote: string) =>
      readLink([
        transport,
        ends,
        { id: 'l', type: 'local-candidate', candidateType: local },
        { id: 'r', type: 'remote-candidate', candidateType: remote },
      ]).link?.route;
    expect(route('host', 'srflx')).toBe('direct');
    expect(route('relay', 'srflx')).toBe('turn');
    expect(route('srflx', 'relay')).toBe('turn');
    expect(readLink([transport, ends]).link?.route).toBeUndefined();
  });

  it('takes the loss the other side reports', () => {
    const theirs = { id: 'r', type: 'remote-inbound-rtp', fractionLost: 0.11 };
    expect(readLink([transport, pair, theirs]).link?.loss).toBe(0.11);
  });
});

describe('linkLevel', () => {
  it('is only as good as the worse of delay and loss', () => {
    expect(linkLevel({ rttMs: 48, loss: 0 })).toBe('good');
    expect(linkLevel({ rttMs: 210, loss: 0 })).toBe('fair');
    expect(linkLevel({ rttMs: 48, loss: 0.04 })).toBe('fair');
    expect(linkLevel({ rttMs: 480, loss: 0 })).toBe('poor');
    expect(linkLevel({ rttMs: 48, loss: 0.11 })).toBe('poor');
  });
});
