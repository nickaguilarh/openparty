/** A reading this close to the known difference refines it. */
const SAME_S = 1;
/** Two readings this close to each other show that the difference changed. */
const CONFIRM_S = 0.5;
/** How much each reading lets go of an earlier, larger one. */
const FORGET_S = 0.02;

/**
 * Disney+'s video element keeps its own clock, so the film's position comes from the time bar,
 * which counts whole seconds. This keeps the difference between the two, to tell the position
 * more precisely than the bar does and to know where to seek.
 */
export class TimelineClock {
  /** Film position minus the video's own time, in seconds. */
  offset: number | undefined;
  #shown: number | undefined;
  #doubted: number | undefined;

  /** Takes what the bar shows while the video is at `videoTime`. */
  read(shown: number, videoTime: number): void {
    const sample = shown - videoTime;
    if (this.offset === undefined) this.offset = sample;
    // An unchanged bar may have stopped updating, so only a new figure says anything.
    else if (shown !== this.#shown) {
      if (Math.abs(sample - this.offset) <= SAME_S) {
        // The bar rounds down, so the largest reading is the closest.
        this.offset = Math.max(this.offset - FORGET_S, sample);
        this.#doubted = undefined;
      } else if (this.#doubted !== undefined && Math.abs(sample - this.#doubted) <= CONFIRM_S) {
        this.offset = sample;
        this.#doubted = undefined;
      } else {
        // Dragging the bar shows places the video is not at. Wait for a second opinion.
        this.#doubted = sample;
      }
    }
    this.#shown = shown;
  }

  reset(): void {
    this.offset = undefined;
    this.#shown = undefined;
    this.#doubted = undefined;
  }
}
