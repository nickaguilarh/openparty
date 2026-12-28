import { type Profile, profileSchema } from '@openparty/protocol';
import { browser } from 'wxt/browser';

const KEY = 'profile';
export const COLORS = [
  '#e8cfa6',
  '#c6a6ff',
  '#8fe388',
  '#7aa7ff',
  '#a3b5cc',
  '#4fd6c1',
  '#d9e88a',
  '#35bdeb',
];

/** The profile lives only on this device. */
export async function loadProfile(): Promise<Profile | undefined> {
  const stored = await browser.storage.local.get(KEY);
  return profileSchema.safeParse(stored[KEY]).data;
}

export async function saveProfile(profile: Profile): Promise<void> {
  await browser.storage.local.set({ [KEY]: profileSchema.parse(profile) });
}
