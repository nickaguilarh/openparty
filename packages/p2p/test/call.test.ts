import { expect, it, vi } from 'vitest';
import { Call, type CaptureSource } from '../src/call.ts';
import type { Party } from '../src/host.ts';

const party = {
  transport: { on: () => () => {}, peers: [] },
  members: [],
  selfId: 'ana',
  on: () => () => {},
  setCall: () => {},
} as unknown as Party;
const stream = () =>
  ({
    getTracks: () => [],
    getAudioTracks: () => [],
    getVideoTracks: () => [],
  }) as unknown as MediaStream;

it('closes a microphone that opens after leaving', async () => {
  let open = (_: MediaStream) => {};
  const source: CaptureSource = {
    open: () =>
      new Promise((resolve) => {
        open = resolve;
      }),
    mute: vi.fn(),
    close: vi.fn(),
  };
  const call = new Call(party, source);
  const joining = call.join();
  // The tab was closed while the browser was asking.
  call.leave();
  const late = stream();
  open(late);
  await joining;
  expect(source.close).toHaveBeenCalledWith(late);
  expect(call.status).toEqual({ inCall: false, mic: false, camera: false });
  call.close();
});

it('keeps a muted microphone muted when it is opened again', async () => {
  const source: CaptureSource = { open: async () => stream(), mute: vi.fn(), close: vi.fn() };
  const call = new Call(party, source);
  await call.join();
  call.setMuted(true);
  await call.switchMicrophone();
  expect(source.mute).toHaveBeenLastCalledWith(call.microphone, true);
  expect(call.status.mic).toBe(false);
  call.close();
  expect(source.close).toHaveBeenCalledTimes(2);
});
