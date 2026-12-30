import type { CaptureSource } from '@openparty/p2p';
import type { Devices, FromUi, Signal, ToUi } from '../messages.ts';
import { HopReceiver } from './hop.ts';

/** Without an answer for this long, the person did not see the question. */
const ANSWER_MS = 60_000;
export const CAPTURE = 'capture:';

interface Request {
  receiver: HopReceiver;
  resolve: (stream: MediaStream) => void;
  reject: (error: unknown) => void;
}

/**
 * Safari only opens the microphone and camera for a page that can be seen. So the chat over the
 * video opens them, and sends them here.
 */
export class PageCapture implements CaptureSource {
  #send: ((message: ToUi) => void) | undefined;
  #requests = new Map<string, Request>();
  #streams = new Map<MediaStream, string>();
  #count = 0;
  #onDevices: ((devices: Devices) => void) | undefined;

  /** The page that can open devices, or none. Losing it ends what it was sending. */
  connect(send: ((message: ToUi) => void) | undefined): void {
    this.#send = undefined;
    for (const channel of [...this.#requests.keys()]) this.#fail(channel, 'AbortError');
    this.#streams.clear();
    this.#send = send;
  }

  open(constraints: MediaStreamConstraints): Promise<MediaStream> {
    const send = this.#send;
    if (!send) return Promise.reject(new DOMException('', 'AbortError'));
    const channel = `${CAPTURE}${++this.#count}`;
    return new Promise((resolve, reject) => {
      const receiver = new HopReceiver(
        (signal) => send({ type: 'signal', channel, signal }),
        (stream) => {
          this.#streams.set(stream, channel);
          resolve(stream);
        },
      );
      this.#requests.set(channel, { receiver, resolve, reject });
      send({ type: 'capture', channel, constraints });
      setTimeout(() => {
        if (![...this.#streams.values()].includes(channel)) this.#fail(channel, 'NotAllowedError');
      }, ANSWER_MS);
    });
  }

  mute(stream: MediaStream, muted: boolean): void {
    // Here too, so nothing is sent even before the other page hears about it.
    for (const track of stream.getAudioTracks()) track.enabled = !muted;
    const channel = this.#streams.get(stream);
    if (channel) this.#send?.({ type: 'captureMute', channel, muted });
  }

  close(stream: MediaStream): void {
    for (const track of stream.getTracks()) track.stop();
    const channel = this.#streams.get(stream);
    this.#streams.delete(stream);
    if (channel) this.#fail(channel, 'AbortError');
  }

  isCamera(channel: string): boolean {
    return [...this.#streams].some(
      ([stream, each]) => each === channel && stream.getVideoTracks().length > 0,
    );
  }

  /** The names of the devices, which only that page can read. */
  devices(): Promise<Devices> {
    return new Promise((resolve) => {
      this.#onDevices = resolve;
      if (this.#send) this.#send({ type: 'enumerate' });
      else resolve({ microphones: [], cameras: [] });
    });
  }

  receive(message: FromUi): void {
    if (message.type === 'found') this.#onDevices?.(message.devices);
    if (message.type === 'captureFailed') this.#fail(message.channel, message.error);
    if (message.type === 'captureEnded') {
      const [stream] = [...this.#streams].find(([, channel]) => channel === message.channel) ?? [];
      for (const track of stream?.getTracks() ?? []) track.dispatchEvent(new Event('ended'));
    }
  }

  signal(channel: string, signal: Signal): void {
    void this.#requests.get(channel)?.receiver.receive(signal);
  }

  #fail(channel: string, error: string): void {
    const request = this.#requests.get(channel);
    if (!request) return;
    this.#requests.delete(channel);
    request.receiver.close();
    // Does nothing if the stream had arrived.
    request.reject(new DOMException('', error));
    this.#send?.({ type: 'release', channel });
  }
}
