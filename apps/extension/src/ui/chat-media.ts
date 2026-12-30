import { listDevices } from '../devices.ts';
import type { FromUi, Signal, ToUi } from '../messages.ts';
import { HopReceiver, HopSender } from '../party/hop.ts';

/** The prefix of the channels with cameras of friends. The others are what we send. */
const CAMERA = 'camera:';

interface Capture {
  stream?: MediaStream;
  hop?: HopSender;
  muted: boolean;
}

/**
 * For browsers where the party's page cannot open the camera, nor share streams with the chat:
 * opens the devices here, and moves every stream over a connection inside this computer.
 */
export class ChatMedia {
  readonly cameras = new Map<string, MediaStream>();
  ownCamera: MediaStream | undefined;
  #receivers = new Map<string, HopReceiver>();
  #captures = new Map<string, Capture>();

  constructor(
    private readonly send: (message: FromUi) => void,
    private readonly onChange: () => void,
  ) {}

  receive(message: ToUi): void {
    if (message.type === 'signal') this.#signal(message.channel, message.signal);
    if (message.type === 'capture') void this.#capture(message.channel, message.constraints);
    if (message.type === 'captureMute') this.#mute(message.channel, message.muted);
    if (message.type === 'release') this.#release(message.channel);
    if (message.type === 'enumerate') {
      void listDevices().then((devices) => this.send({ type: 'found', devices }));
    }
  }

  close(): void {
    for (const channel of [...this.#receivers.keys(), ...this.#captures.keys()]) {
      this.#release(channel);
    }
  }

  #signal(channel: string, signal: Signal): void {
    if (!channel.startsWith(CAMERA)) {
      void this.#captures.get(channel)?.hop?.receive(signal);
      return;
    }
    if (signal.description) this.#receivers.get(channel)?.close();
    let receiver = this.#receivers.get(channel);
    if (!receiver || signal.description) {
      const next = new HopReceiver(
        (answer) => this.send({ type: 'signal', channel, signal: answer }),
        (stream) => {
          if (this.#receivers.get(channel) !== next) return;
          this.cameras.set(channel.slice(CAMERA.length), stream);
          this.onChange();
        },
      );
      receiver = next;
      this.#receivers.set(channel, next);
    }
    void receiver.receive(signal);
  }

  async #capture(channel: string, constraints: MediaStreamConstraints): Promise<void> {
    const capture: Capture = { muted: false };
    this.#captures.set(channel, capture);
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia(constraints);
    } catch (error) {
      this.#captures.delete(channel);
      const name = error instanceof DOMException ? error.name : '';
      this.send({ type: 'captureFailed', channel, error: name });
      return;
    }
    // It may have been released while the browser was asking.
    if (this.#captures.get(channel) !== capture) {
      for (const track of stream.getTracks()) track.stop();
      return;
    }
    capture.stream = stream;
    this.#mute(channel, capture.muted);
    for (const track of stream.getTracks()) {
      track.onended = () => this.send({ type: 'captureEnded', channel });
    }
    capture.hop = new HopSender(stream, (signal) => this.send({ type: 'signal', channel, signal }));
    if (stream.getVideoTracks().length === 0) return;
    this.ownCamera = stream;
    this.onChange();
  }

  #mute(channel: string, muted: boolean): void {
    const capture = this.#captures.get(channel);
    if (!capture) return;
    capture.muted = muted;
    for (const track of capture.stream?.getAudioTracks() ?? []) track.enabled = !muted;
  }

  #release(channel: string): void {
    this.#receivers.get(channel)?.close();
    this.#receivers.delete(channel);
    this.cameras.delete(channel.slice(CAMERA.length));
    const { stream, hop } = this.#captures.get(channel) ?? {};
    this.#captures.delete(channel);
    hop?.close();
    for (const track of stream?.getTracks() ?? []) {
      track.onended = null;
      track.stop();
    }
    if (stream && this.ownCamera === stream) this.ownCamera = undefined;
    this.onChange();
  }
}
