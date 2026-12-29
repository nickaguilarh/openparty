export const MAX_RETRIES = 5;
/** A join that reports nothing for this long has failed too. */
export const ATTEMPT_MS = 20_000;
export const PAUSE_MS = 2000;

interface RetryActions {
  connected: () => boolean;
  /** Joins again. */
  again: () => Promise<void>;
  /** Every retry failed. */
  gaveUp: () => void;
  note: (text: string) => void;
}

/** Tries to connect again, a few times, when an attempt fails or stays silent. */
export class Retries {
  /** Which retry is under way; 0 during the first attempt and once it is over. */
  current = 0;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #watching = false;
  #pausing = false;

  constructor(private readonly actions: RetryActions) {}

  /** Starts counting on the first attempt. */
  watch(): void {
    this.stop();
    this.#watching = true;
    this.#wait();
  }

  /** `true` when another attempt will follow, so there is nothing to tell the person yet. */
  fail(): boolean {
    if (!this.#watching) return false;
    // Several errors can come from one attempt.
    if (this.#pausing) return true;
    clearTimeout(this.#timer);
    if (this.current >= MAX_RETRIES) {
      this.actions.note('gave up');
      this.stop();
      return false;
    }
    this.current += 1;
    this.#pausing = true;
    this.#timer = setTimeout(async () => {
      this.#pausing = false;
      this.actions.note(`retry ${this.current} of ${MAX_RETRIES}`);
      this.#wait();
      try {
        await this.actions.again();
      } catch (error) {
        this.actions.note(String(error));
      }
    }, PAUSE_MS);
    return true;
  }

  succeed(): void {
    if (!this.#watching || this.#pausing) return;
    this.actions.note('connected');
    this.stop();
  }

  stop(): void {
    clearTimeout(this.#timer);
    this.#watching = this.#pausing = false;
    this.current = 0;
  }

  #wait(): void {
    this.#timer = setTimeout(() => {
      if (this.actions.connected()) return this.succeed();
      this.actions.note(`no answer after ${ATTEMPT_MS / 1000} s`);
      if (!this.fail()) this.actions.gaveUp();
    }, ATTEMPT_MS);
  }
}
