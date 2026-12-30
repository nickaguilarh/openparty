import { browser } from 'wxt/browser';
import { z } from 'zod';

const KEY = 'volumes';
const MAX_PEOPLE = 50;
const volumesSchema = z.array(z.tuple([z.string().max(32), z.number().min(0).max(1)]));

const keyOf = (name: string) => name.trim().toLowerCase();

/**
 * The volume you chose for each friend, kept on this device. Every party gives people new IDs, so
 * they are known by nickname, and two friends with the same one start with the same volume.
 */
export class Volumes {
  #known = new Map<string, number>();
  readonly #loading = this.#load();

  /** Undefined for someone whose volume you never changed. */
  async get(name: string): Promise<number | undefined> {
    await this.#loading;
    return this.#known.get(keyOf(name));
  }

  async set(name: string, volume: number): Promise<void> {
    await this.#loading;
    const key = keyOf(name);
    // Moved to the end, so whoever was changed longest ago is forgotten first.
    this.#known.delete(key);
    if (volume < 1) this.#known.set(key, volume);
    await browser.storage.local.set({ [KEY]: [...this.#known].slice(-MAX_PEOPLE) });
  }

  async #load(): Promise<void> {
    const stored = await browser.storage.local.get(KEY);
    this.#known = new Map(volumesSchema.safeParse(stored[KEY]).data);
  }
}
