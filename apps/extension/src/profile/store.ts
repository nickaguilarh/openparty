import { type Profile, profileSchema } from '@openparty/protocol';
import { browser } from 'wxt/browser';

const KEY = 'profile';
export const COLORS = ['#e5484d', '#f76b15', '#d6a400', '#30a46c', '#0091ff', '#8e4ec6', '#e93d82'];

/** The profile lives only on this device. */
export async function loadProfile(): Promise<Profile | undefined> {
  const stored = await browser.storage.local.get(KEY);
  return profileSchema.safeParse(stored[KEY]).data;
}

export async function saveProfile(profile: Profile): Promise<void> {
  await browser.storage.local.set({ [KEY]: profileSchema.parse(profile) });
}
