import type { Browser } from 'wxt/browser';
import { type FromPlayer, fromPlayerSchema, type ToPlayer } from '../messages.ts';

type Port = Browser.runtime.Port;
interface Frame {
  port: Port;
  area: number;
}

export interface VideoTabEvents {
  /** The page in the tab changed, for example to the next episode. */
  onPage: (page: { url: string; title: string }) => void;
  onMessage: (message: Exclude<FromPlayer, { type: 'frame' }>) => void;
  /** A frame with a video is now being controlled, or none is. */
  onActive: (active: boolean) => void;
}

/**
 * The scripts in the browser tab with the video. Picks the frame with the largest player. The
 * background puts the scripts there, as only it can.
 */
export class VideoTab {
  #frames = new Map<number, Frame>();
  #active: number | undefined;

  constructor(private readonly events: VideoTabEvents) {}

  send(message: ToPlayer): void {
    const frame = this.#active === undefined ? undefined : this.#frames.get(this.#active);
    if (frame) this.#post(frame.port, message);
  }

  /** The caller has checked that the port comes from the party's tab. */
  accept(port: Port): void {
    const frameId = port.sender?.frameId;
    if (frameId === undefined) return;
    this.#frames.set(frameId, { port, area: 0 });
    // The page's script restarted, so it must be told again to take control.
    if (frameId === this.#active) this.#active = undefined;
    port.onMessage.addListener((raw: unknown) => {
      const message = fromPlayerSchema.safeParse(raw).data;
      if (message && this.#frames.get(frameId)?.port === port) this.#onMessage(frameId, message);
    });
    port.onDisconnect.addListener(() => {
      if (this.#frames.get(frameId)?.port !== port) return;
      this.#frames.delete(frameId);
      this.#choose();
    });
  }

  /** Lets go of the tab. `keepChat` leaves the chat there to say why the party ended. */
  end(keepChat = false): void {
    for (const { port } of this.#frames.values()) {
      this.#post(port, { type: 'end', keepChat });
      port.disconnect();
    }
    this.#frames.clear();
    this.#choose();
  }

  #onMessage(frameId: number, message: FromPlayer): void {
    if (message.type !== 'frame') {
      if (frameId === this.#active) this.events.onMessage(message);
      return;
    }
    const frame = this.#frames.get(frameId);
    if (!frame) return;
    frame.area = message.area;
    if (frameId === 0) this.events.onPage({ url: message.url, title: message.title });
    this.#choose();
  }

  #choose(): void {
    const best = [...this.#frames]
      .filter(([, frame]) => frame.area > 0)
      .sort(([, a], [, b]) => b.area - a.area)[0]?.[0];
    if (best === this.#active) return;
    this.send({ type: 'control', active: false });
    this.#active = best;
    this.send({ type: 'control', active: true });
    this.events.onActive(best !== undefined);
  }

  #post(port: Port, message: ToPlayer): void {
    try {
      port.postMessage(message);
    } catch {
      // The page is navigating; its script will connect again.
    }
  }
}
