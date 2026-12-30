import { DEFAULT_ICE_SERVERS, type NetworkConfig } from '@openparty/p2p';
import type { Turn } from '@openparty/protocol';
import { browser } from 'wxt/browser';
import { z } from 'zod';

const KEY = 'settings';
const STUN = 'stun:stun.cloudflare.com:3478';
/** The default before; it was saved with every profile, so it cannot count as a choice. */
const OLD_STUN = 'stun:stun.l.google.com:19302';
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
  /** Puts our TURN server in the invites we make, so friends need no settings. */
  shareTurn: z.boolean().default(true),
  stunUrl: z
    .string()
    .regex(/^(stun:[^\s]+)?$/)
    .default(STUN)
    .transform((url) => (url === OLD_STUN ? STUN : url)),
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

const turnServer = ({ url, username, credential }: Turn): RTCIceServer => ({
  urls: url,
  username,
  credential,
});

/** `invited` is the TURN server lent by the invite, used along with our own. */
export const toNetworkConfig = (settings: Settings, invited?: Turn): NetworkConfig => ({
  iceServers: [
    ...(settings.stunUrl === DEFAULT_ICE_SERVERS[0]?.urls
      ? DEFAULT_ICE_SERVERS
      : settings.stunUrl
        ? [{ urls: settings.stunUrl }]
        : []),
    ...(settings.turn ? [turnServer(settings.turn)] : []),
    ...(invited && invited.url !== settings.turn?.url ? [turnServer(invited)] : []),
  ],
  relayUrls: settings.relayUrls,
});
