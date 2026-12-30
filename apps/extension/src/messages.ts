import type { LinkLevel } from '@openparty/p2p';
import {
  type ChatEntry,
  cleanText,
  type Presence,
  playbackSchema,
  presenceSchema,
  reactionSchema,
} from '@openparty/protocol';
import { z } from 'zod';
import type { MessageKey } from './i18n.ts';
import type { EngineTarget } from './sync/engine.ts';

/** Ports opened towards the party window. */
export const PLAYER_PORT = 'openparty-player';
export const SIDEBAR_PORT = 'openparty-sidebar';
export const REACTIONS_PORT = 'openparty-reactions';
/** How long a reaction floats over the video, and how long it stays on a person. */
export const RISE_MS = 4800;
export const STICKER_MS = 3600;

/** From the video tab. Every frame opens its own port and reports how large its video is. */
export const fromPlayerSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('frame'),
    top: z.boolean(),
    area: z.number().min(0),
    url: z.string().max(4096),
    title: z.string().max(1000).transform(cleanText),
  }),
  z.object({ type: z.literal('local'), playback: playbackSchema }),
  z.object({ type: z.literal('presence'), presence: presenceSchema }),
  z.object({ type: z.literal('blocked'), blocked: z.boolean() }),
  z.object({ type: z.literal('drift'), driftMs: z.number() }),
]);
export type FromPlayer = z.infer<typeof fromPlayerSchema>;

export type ToPlayer =
  | { type: 'control'; active: boolean }
  | { type: 'target'; target: EngineTarget; canControl: boolean }
  /** The next state of this video becomes the party's starting point. */
  | { type: 'lead' }
  | { type: 'volume'; factor: number }
  | { type: 'sidebar'; visible: boolean };

/** What two pages of the extension say to agree on a connection between themselves. */
export const signalSchema = z.object({
  description: z
    .object({ type: z.enum(['offer', 'answer']), sdp: z.string().max(100_000) })
    .optional(),
  candidate: z
    .object({
      candidate: z.string().max(2000).optional(),
      sdpMid: z.string().max(100).nullable().optional(),
      sdpMLineIndex: z.number().int().nullable().optional(),
    })
    .optional(),
});
export type Signal = z.infer<typeof signalSchema>;

export const fromSidebarSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('chat'), text: z.string().max(4000) }),
  z.object({ type: z.literal('continue') }),
  z.object({ type: z.literal('reaction'), emoji: reactionSchema }),
  /** Starts or stops the copy of the picture that the chat can float. */
  z.object({ type: z.literal('mirror'), on: z.boolean() }),
  /** Whether that copy floats now. Until then it only has to be ready for the click. */
  z.object({ type: z.literal('floating'), on: z.boolean() }),
  z.object({ type: z.literal('signal'), signal: signalSchema }),
  /** Brings the party window forward, for what only it can do. */
  z.object({ type: z.literal('show') }),
  /** Either one joins the call first. */
  z.object({ type: z.literal('mic') }),
  z.object({ type: z.literal('camera') }),
  z.object({ type: z.literal('leave') }),
]);
export type FromSidebar = z.infer<typeof fromSidebarSchema>;

export const presenceText = {
  ready: 'presenceReady',
  buffering: 'presenceBuffering',
  ad: 'presenceAd',
  'no-video': 'presenceNoVideo',
} as const satisfies Record<Presence, MessageKey>;

export interface PersonView {
  id: string;
  name: string;
  color: string;
  avatar?: string;
  self: boolean;
  host: boolean;
  duplicateName: boolean;
  presence: Presence;
  /** How the connection to them is doing. Never set for ourselves. */
  link?: LinkView;
  /** Reached only through the relays, so without camera or voice. */
  relayed?: boolean;
  /** Their face is in the picture of the cameras, so the chat does not draw them again. */
  camera?: boolean;
}
export interface LinkView {
  level: LinkLevel;
  ms: number;
  /** Whole percent. */
  loss: number;
  /** Height of their picture, or why there is none. Missing unless both are in the call. */
  video?: number | 'off' | 'voice';
}
/** Everything the on-page chat needs to draw itself. */
export interface PartyView {
  people: PersonView[];
  chat: ChatEntry[];
  status: { text: string; canContinue: boolean };
  call: { ready: boolean; inCall: boolean; mic: boolean; camera: boolean };
}
export type ToSidebar = { type: 'view'; view: PartyView } | { type: 'signal'; signal: Signal };

/** One reaction, ready to be drawn over the video. */
export interface ToReactions {
  emoji: string;
  name: string;
  color: string;
}

/** Chat panel size, sent by our own iframe to the script that placed it. */
export const SIDEBAR_TOGGLE = 'openparty:sidebar-open';
/** Whether the chat has a video floating in Picture in Picture, sent the same way. */
export const SIDEBAR_FLOATING = 'openparty:sidebar-floating';
