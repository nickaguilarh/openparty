import {
  type ChatEntry,
  cleanText,
  type Presence,
  playbackSchema,
  presenceSchema,
} from '@openparty/protocol';
import { z } from 'zod';
import type { MessageKey } from './i18n.ts';
import type { EngineTarget } from './sync/engine.ts';

/** Ports opened towards the party window. */
export const PLAYER_PORT = 'openparty-player';
export const SIDEBAR_PORT = 'openparty-sidebar';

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

export const fromSidebarSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('chat'), text: z.string().max(4000) }),
  z.object({ type: z.literal('continue') }),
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
}
/** Everything the on-page chat needs to draw itself. */
export interface PartyView {
  people: PersonView[];
  chat: ChatEntry[];
  status: { text: string; canContinue: boolean };
}
export interface ToSidebar {
  type: 'view';
  view: PartyView;
}

/** Chat panel size, sent by our own iframe to the script that placed it. */
export const SIDEBAR_TOGGLE = 'openparty:sidebar-open';
