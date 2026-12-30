import { h } from '../ui/dom.ts';

/** Plays what each person says, with a volume of its own. */
export class Voices {
  #players = new Map<string, HTMLAudioElement>();

  /** `onNew` runs once for each person, when they are first heard. */
  constructor(
    private readonly home: HTMLElement,
    private readonly onNew: (id: string, player: HTMLAudioElement) => void,
  ) {}

  update(streams: ReadonlyMap<string, MediaStream>, members: ReadonlySet<string>): void {
    for (const [id, player] of this.#players) {
      // Someone who leaves the call and comes back keeps the volume you chose.
      if (!streams.has(id)) player.srcObject = null;
      if (members.has(id)) continue;
      player.remove();
      this.#players.delete(id);
    }
    for (const [id, stream] of streams) {
      let player = this.#players.get(id);
      if (!player) {
        player = h('audio', { autoplay: true });
        this.#players.set(id, player);
        this.home.append(player);
        this.onNew(id, player);
      }
      if (player.srcObject !== stream) player.srcObject = stream;
    }
  }

  /** The person's player, while they are in the call. */
  get(id: string): HTMLAudioElement | undefined {
    const player = this.#players.get(id);
    return player?.srcObject ? player : undefined;
  }
}
