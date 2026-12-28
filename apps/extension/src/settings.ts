import { DEFAULT_ICE_SERVERS, type NetworkConfig } from '@openparty/p2p';
import { browser } from 'wxt/browser';
import { z } from 'zod';

const KEY = 'settings';
const settingsSchema = z.object({
  relayUrls: z
    .array(z.url({ protocol: /^wss?$/ }))
    .max(20)
    .default([]),
  /** Used only when someone's network blocks direct connections. */
  turn: z
    .object({
      url: z.string().regex(/^turns?:[^\s]+$/),
      username: z.string().max(200),
      credential: z.string().max(200),
    })
    .optional(),
  stunUrl: z
    .string()
    .regex(/^(stun:[^\s]+)?$/)
    .default('stun:stun.cloudflare.com:3478'),
  joinPage: z.union([z.literal(''), z.url({ protocol: /^https?$/ })]).default(''),
  lowerVolume: z.boolean().default(true),
  noticeSeen: z.boolean().default(false),
});
export type Settings = z.infer<typeof settingsSchema>;

export async function loadSettings(): Promise<Settings> {
  const stored = await browser.storage.local.get(KEY);
  return settingsSchema.safeParse(stored[KEY] ?? {}).data ?? settingsSchema.parse({});
}

/** Throws when a value is not valid. */
export async function saveSettings(change: Partial<Settings>): Promise<Settings> {
  const next = settingsSchema.parse({ ...(await loadSettings()), ...change });
  await browser.storage.local.set({ [KEY]: next });
  return next;
}

export const toNetworkConfig = (settings: Settings): NetworkConfig => ({
  iceServers: [
    ...(settings.stunUrl === DEFAULT_ICE_SERVERS[0]?.urls
      ? DEFAULT_ICE_SERVERS
      : settings.stunUrl
        ? [{ urls: settings.stunUrl }]
        : []),
    ...(settings.turn
      ? [
          {
            urls: settings.turn.url,
            username: settings.turn.username,
            credential: settings.turn.credential,
          },
        ]
      : []),
  ],
  relayUrls: settings.relayUrls,
});
