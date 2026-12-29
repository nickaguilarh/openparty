import { z } from 'zod';

export const PROTOCOL_VERSION = 1;
export const MAX_PEERS = 8;
export const MAX_CAMERAS = 4;
export const MAX_MESSAGE_BYTES = 16 * 1024;
export const MAX_PROFILE_BYTES = 48 * 1024;
export const MAX_AVATAR_BYTES = 32 * 1024;

const peerId = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[\w.:=+/-]+$/);
const positionMs = z
  .number()
  .finite()
  .min(0)
  .max(1000 * 60 * 60 * 48);
const timeMs = z.number().finite().min(0).max(Number.MAX_SAFE_INTEGER);
const counter = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

/** Removes control and text-direction characters that could disguise a name or message. */
export const cleanText = (text: string): string =>
  // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping them is the point
  text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '').trim();

export const playbackSchema = z.object({
  paused: z.boolean(),
  positionMs,
  rate: z.number().min(0.25).max(4),
});
export type Playback = z.infer<typeof playbackSchema>;

export const videoSchema = z.object({
  url: z
    .url()
    .max(2048)
    .refine((url) => /^https?:\/\//i.test(url), 'Only web pages are allowed'),
  title: z.string().max(300).transform(cleanText),
});
export type VideoRef = z.infer<typeof videoSchema>;

export const profileSchema = z.object({
  nickname: z.string().max(80).transform(cleanText).pipe(z.string().min(1).max(32)),
  color: z.string().regex(/^#[0-9a-f]{6}$/i),
  /** Base64 WebP. The type prefix is added by the receiver, so SVG can never be sent. */
  avatar: z
    .string()
    .max(Math.ceil((MAX_AVATAR_BYTES * 4) / 3) + 4)
    .regex(/^UklGR[A-Za-z0-9+/]*={0,2}$/)
    .optional(),
});
export type Profile = z.infer<typeof profileSchema>;

export const controlModeSchema = z.enum(['everyone', 'host']);
export type ControlMode = z.infer<typeof controlModeSchema>;

export const presenceSchema = z.enum(['ready', 'buffering', 'ad', 'no-video']);
export type Presence = z.infer<typeof presenceSchema>;

export const callStatusSchema = z.object({
  inCall: z.boolean(),
  mic: z.boolean(),
  camera: z.boolean(),
});
export type CallStatus = z.infer<typeof callStatusSchema>;

/** The only reactions there are, so nobody can float other text over someone's film. */
export const REACTIONS = ['😂', '❤️', '😮', '😢', '🔥', '👏'] as const;
export const reactionSchema = z.enum(REACTIONS);
export type Reaction = z.infer<typeof reactionSchema>;

export const messageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('hello'), version: z.number().int() }),
  /** Host only. Members are listed in the order they joined; that order decides takeover. */
  z.object({
    type: z.literal('roster'),
    term: counter,
    members: z.array(peerId).min(1).max(MAX_PEERS),
    control: controlModeSchema,
  }),
  z.object({ type: z.literal('profile'), profile: profileSchema }),
  /** Host only. `hostTimeMs` is when `positionMs` was true on the host's clock. */
  z.object({
    type: z.literal('state'),
    term: counter,
    seq: counter,
    hostTimeMs: timeMs,
    playback: playbackSchema,
    waitingFor: z.array(peerId).max(MAX_PEERS),
    by: peerId.optional(),
  }),
  /** Asks the host to change playback. */
  z.object({ type: z.literal('control'), playback: playbackSchema }),
  /** Host only. */
  z.object({ type: z.literal('video'), video: videoSchema }),
  z.object({
    type: z.literal('chat'),
    id: z.string().min(8).max(64),
    text: z.string().max(4000).transform(cleanText).pipe(z.string().min(1).max(2000)),
  }),
  z.object({ type: z.literal('reaction'), emoji: reactionSchema }),
  z.object({ type: z.literal('presence'), presence: presenceSchema }),
  z.object({ type: z.literal('call'), status: callStatusSchema }),
  z.object({ type: z.literal('continue') }),
  z.object({ type: z.literal('ping'), sentMs: timeMs }),
  z.object({ type: z.literal('pong'), sentMs: timeMs, hostTimeMs: timeMs }),
  /** Host only. Moves everyone except a removed guest to a new private room. */
  z.object({
    type: z.literal('rekey'),
    room: z.string().min(16).max(64),
    password: z.string().min(16).max(64),
  }),
  /** Host only. Tells everyone to disconnect `peer`. */
  z.object({ type: z.literal('removed'), peer: peerId }),
  z.object({ type: z.literal('bye') }),
]);
export type Message = z.infer<typeof messageSchema>;
export type MessageType = Message['type'];

const byteLength = (text: string) => new TextEncoder().encode(text).byteLength;

export const encodeMessage = (message: Message): string => JSON.stringify(message);

/** Returns undefined for anything malformed, oversized or unknown. Never throws. */
export function decodeMessage(data: unknown): Message | undefined {
  if (typeof data !== 'string' || data.length > MAX_PROFILE_BYTES) return undefined;
  const size = byteLength(data);
  if (size > MAX_PROFILE_BYTES) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    return undefined;
  }
  const result = messageSchema.safeParse(parsed);
  if (!result.success) return undefined;
  if (result.data.type !== 'profile' && size > MAX_MESSAGE_BYTES) return undefined;
  return result.data;
}

export interface ChatEntry {
  id: string;
  from: string;
  name: string;
  text: string;
  atMs: number;
}
