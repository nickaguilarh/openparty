import { type Profile, profileSchema } from '@openparty/protocol';
import { browser } from 'wxt/browser';
import { z } from 'zod';
import { settingsChangeSchema } from './messages.ts';
import { type Session, sessionSchema } from './session.ts';
import type { Settings } from './settings.ts';

/*
 * One-time messages between the background and our other pages. The background can stop at any
 * moment and starts again when one of these arrives, so nothing may depend on its memory.
 */

const tabId = z.number().int();

/** What the popup and the chat ask for. */
export const requestSchema = z.discriminatedUnion('type', [
  /** Starts a party with the video of this tab. */
  z.object({ type: z.literal('start'), tabId, mode: z.enum(['relay', 'manual']) }),
  /** `tabId` is where the chat appears until the shared video is open. */
  z.object({ type: z.literal('join'), code: z.string().max(40_000), tabId: tabId.optional() }),
  /** Comes back to the party that was saved, opening its video in this tab. */
  z.object({ type: z.literal('resume'), tabId: tabId.optional() }),
  z.object({ type: z.literal('forget') }),
  /** Opens the shared video in the party's tab, or in this one if it has none. */
  z.object({ type: z.literal('openVideo'), tabId: tabId.optional() }),
  /** Moves the party to this tab. */
  z.object({ type: z.literal('useTab'), tabId }),
  /** The person allowed the site that a request was waiting for. */
  z.object({ type: z.literal('granted') }),
  /** Brings the party's tab forward. */
  z.object({ type: z.literal('showTab') }),
  /** Opens a page that can ask for the microphone and camera when the chat cannot. */
  z.object({ type: z.literal('askDevices') }),
  /** Succeeds if there is a party, after bringing back one that stopped by accident. */
  z.object({ type: z.literal('check') }),
]);
export type Request = z.infer<typeof requestSchema>;

/**
 * A request that needs a site the browser is asking the person about. It waits in
 * `storage.session`, because the popup may close before the answer.
 */
export const WAITING = 'waiting';
export const WAITING_MS = 60_000;
export const waitingSchema = z.object({
  request: requestSchema,
  origins: z.array(z.string()),
  atMs: z.number(),
});
export type Waiting = z.infer<typeof waitingSchema>;

/**
 * `access`: we may not use that site, and only the popup can ask. `busy`: there is a party
 * already. `none`: there is no party.
 */
export type RequestError = 'access' | 'busy' | 'none' | 'failed';
export type Reply = { ok: true } | { ok: false; error: RequestError };

/** What the offscreen document asks for, as it cannot do it itself. */
export const errandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('boot') }),
  /** Ready for the script in the video tab. */
  z.object({ type: z.literal('attach') }),
  z.object({
    type: z.literal('session'),
    id: z.string(),
    change: sessionSchema
      .pick({ invite: true, identity: true, alone: true, video: true })
      .partial(),
  }),
  z.object({ type: z.literal('ended'), id: z.string(), away: z.boolean() }),
  /** Moves our tab to the party's next video, only if we may use that site. */
  z.object({ type: z.literal('follow'), url: z.string().max(4096) }),
  z.object({ type: z.literal('settings'), change: settingsChangeSchema }),
  z.object({ type: z.literal('profile'), profile: profileSchema }),
  z.object({ type: z.literal('volume'), name: z.string().max(100) }),
  z.object({
    type: z.literal('saveVolume'),
    name: z.string().max(100),
    volume: z.number().min(0).max(1),
  }),
  /** Marks the icon of the toolbar while the microphone or camera is on. */
  z.object({ type: z.literal('live'), on: z.boolean() }),
]);
export type Errand = z.infer<typeof errandSchema>;

export interface Boot {
  session: Session;
  settings: Settings;
  profile: Profile | undefined;
}
interface Results {
  boot: Boot | undefined;
  /** Undefined when a value was not valid and nothing was saved. */
  settings: Settings | undefined;
  volume: number | undefined;
  follow: boolean | undefined;
}

/** What the background tells the offscreen document. */
export const newsSchema = z.discriminatedUnion('type', [
  /** The party moved to another tab, or lost the one it had. */
  z.object({ type: z.literal('tab'), tabId: tabId.optional() }),
  /** The page of the tab finished loading, and whether we may use it. */
  z.object({ type: z.literal('page'), usable: z.boolean() }),
]);
export type News = z.infer<typeof newsSchema>;

/** From the script in the video tab, when the party went silent. */
export const LOST = 'openparty-lost';

/** Every page of the extension hears these, so each one says who it is for. */
export const envelopeSchema = z.object({
  to: z.enum(['background', 'offscreen']),
  request: z.unknown().optional(),
  errand: z.unknown().optional(),
  news: z.unknown().optional(),
});
type Envelope = z.infer<typeof envelopeSchema>;

const post = (envelope: Envelope): Promise<unknown> => browser.runtime.sendMessage(envelope);

export async function request(message: Request): Promise<Reply> {
  const failed: Reply = { ok: false, error: 'failed' };
  try {
    return ((await post({ to: 'background', request: message })) as Reply | undefined) ?? failed;
  } catch {
    return failed;
  }
}

type Result<T> = T extends keyof Results ? Results[T] : undefined;
export async function errand<T extends Errand['type']>(
  message: Extract<Errand, { type: T }>,
): Promise<Result<T>> {
  return ((await post({ to: 'background', errand: message })) ?? undefined) as Result<T>;
}

export const tell = (news: News): Promise<unknown> =>
  // Nobody listens when there is no party.
  post({ to: 'offscreen', news }).catch(() => undefined);
