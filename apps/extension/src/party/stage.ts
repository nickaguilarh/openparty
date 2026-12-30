/** Faces shown at once. With more cameras than this, whoever speaks takes a place. */
export const SHOWN_CAMERAS = 4;

/**
 * Decides which cameras are on screen. A person keeps their place until someone without one
 * speaks, so faces do not jump around.
 */
export class Stage {
  #shown: string[] = [];
  #spoke = new Map<string, number>();

  /** Returns who is shown, in the order of their places. */
  pick(
    cameras: readonly string[],
    speaking: ReadonlySet<string>,
    self: string,
    now: number,
  ): readonly string[] {
    for (const id of speaking) this.#spoke.set(id, now);
    const shown = this.#shown.filter((id) => cameras.includes(id));
    // Free places go to whoever is talking, then to friends: you know how you look.
    const rank = (id: string) => (speaking.has(id) ? 0 : id === self ? 2 : 1);
    const waiting = cameras.filter((id) => !shown.includes(id)).sort((a, b) => rank(a) - rank(b));
    shown.push(...waiting.slice(0, SHOWN_CAMERAS - shown.length));

    for (const id of waiting) {
      if (id === self || !speaking.has(id) || shown.includes(id)) continue;
      // Your own place goes first, then that of whoever has been quiet the longest.
      const quietSince = (each: string) =>
        each === self ? -Infinity : (this.#spoke.get(each) ?? Number.MIN_SAFE_INTEGER);
      const [leaving] = shown
        .filter((each) => !speaking.has(each))
        .sort((a, b) => quietSince(a) - quietSince(b));
      if (leaving === undefined) break;
      shown[shown.indexOf(leaving)] = id;
    }
    this.#shown = shown;
    return shown;
  }
}
