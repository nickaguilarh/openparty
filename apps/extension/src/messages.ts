import type { CallProblem, LinkLevel, TransportProblem } from '@openparty/p2p';
import {
  type CallStatus,
  type ChatEntry,
  type ControlMode,
  cleanText,
  controlModeSchema,
  type Presence,
  type Profile,
  playbackSchema,
  presenceSchema,
  profileSchema,
  reactionSchema,
} from '@openparty/protocol';
import { z } from 'zod';
import type { Settings } from './settings.ts';
import type { EngineTarget } from './sync/engine.ts';

/*
 * Who talks to whom:
 * - The party lives in a hidden page of the extension, the offscreen document.
 * - The script in the video tab, the chat, the reactions and the popup open a port to it.
 * - The offscreen document may only use `runtime`, so the background does the rest for it.
 *   Requests to the background are in `requests.ts`.
 */
export const PLAYER_PORT = 'openparty-player';
export const SIDEBAR_PORT = 'openparty-sidebar';
export const POPUP_PORT = 'openparty-popup';
export const REACTIONS_PORT = 'openparty-reactions';
/** How long a reaction floats over the video, and how long it stays on a person. */
export const RISE_MS = 4800;
export const STICKER_MS = 3600;

// The script in the video tab

/** Every frame opens its own port and reports how large its video is. */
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
  /** The party is over here. The chat can stay a little longer, to say why. */
  | { type: 'end'; keepChat: boolean };

// The interface: the chat over the video and the popup of the toolbar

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

export type DeviceKind = 'microphone' | 'camera';
const deviceSchema = z.object({ id: z.string().max(500), label: z.string().max(500) });
export const devicesSchema = z.object({
  microphones: z.array(deviceSchema).max(50),
  cameras: z.array(deviceSchema).max(50),
});
export type Devices = z.infer<typeof devicesSchema>;

const person = z.string().min(1).max(128);
/** One stream crossing between the offscreen document and the chat. */
const channel = z.string().min(1).max(160);
const text = z.string().max(500);

/** The values are checked again when they are saved, which is what can fail with a reply. */
export const settingsChangeSchema = z.object({
  relayUrls: z.array(text).max(1000).optional(),
  stunUrl: text.optional(),
  /** `null` removes it: a missing value means no change. */
  turn: z.object({ url: text, username: text, credential: text }).nullable().optional(),
  shareTurn: z.boolean().optional(),
  joinPage: text.optional(),
  lowerVolume: z.boolean().optional(),
});
export type SettingsChange = z.infer<typeof settingsChangeSchema>;

export const fromUiSchema = z.discriminatedUnion('type', [
  /**
   * First message of the chat over the video. `direct` means it can show the streams of the
   * offscreen document, which opens the camera itself. `hop` means streams must cross over a
   * connection, and that only this page can open the camera.
   */
  z.object({ type: z.literal('hello'), media: z.enum(['direct', 'hop']) }),
  z.object({ type: z.literal('chat'), text: z.string().max(4000) }),
  z.object({ type: z.literal('reaction'), emoji: reactionSchema }),
  /** Stops waiting for whoever is not ready. */
  z.object({ type: z.literal('continue') }),
  /** A host without a video shares the page of the party's tab. */
  z.object({ type: z.literal('share') }),
  /** Both join the call first if needed. After that they turn the device on or off. */
  z.object({ type: z.literal('mic') }),
  z.object({ type: z.literal('camera') }),
  z.object({ type: z.literal('hangUp') }),
  /** Mutes the microphone except while `talk` is on. */
  z.object({ type: z.literal('pushToTalk'), on: z.boolean() }),
  z.object({ type: z.literal('talk'), on: z.boolean() }),
  /** Answered with `devices`. */
  z.object({ type: z.literal('devices') }),
  z.object({
    type: z.literal('chooseDevice'),
    kind: z.enum(['microphone', 'camera']),
    id: z.string().max(500),
  }),
  /** `save` remembers it for the next party; leave it out while a slider is still moving. */
  z.object({
    type: z.literal('volume'),
    person,
    volume: z.number().min(0).max(1),
    save: z.boolean(),
  }),
  z.object({ type: z.literal('mute'), person, muted: z.boolean() }),
  /** Host only, like `control`. */
  z.object({ type: z.literal('remove'), person }),
  z.object({ type: z.literal('control'), mode: controlModeSchema }),
  /** Manual codes. Answered with `code` and `replied`. */
  z.object({ type: z.literal('createCode') }),
  z.object({ type: z.literal('acceptReply'), code: z.string().max(40_000) }),
  /** Both answered with `settings`. */
  z.object({ type: z.literal('settings'), change: settingsChangeSchema }),
  z.object({ type: z.literal('profile'), profile: profileSchema }),
  /** Sends `log` now and whenever it changes, until turned off. */
  z.object({ type: z.literal('log'), on: z.boolean() }),
  /** Tries the same invite again after a failure. */
  z.object({ type: z.literal('retry') }),
  z.object({ type: z.literal('leave') }),
  // Only for `hop`
  z.object({ type: z.literal('signal'), channel, signal: signalSchema }),
  z.object({ type: z.literal('captureFailed'), channel, error: z.string().max(100) }),
  z.object({ type: z.literal('captureEnded'), channel }),
  z.object({ type: z.literal('found'), devices: devicesSchema }),
]);
export type FromUi = z.infer<typeof fromUiSchema>;

export interface LinkView {
  level: LinkLevel;
  ms: number;
  /** Whole percent. */
  loss: number;
  /** Height of their picture, or why there is none. Missing unless both are in the call. */
  video?: number | 'off' | 'voice';
}

export interface PersonView {
  id: string;
  /** Empty until they send their profile. `personName` has what to write. */
  name: string;
  color: string;
  /** Base64 WebP. Travels in `faces`, and `PartyClient` puts it here. */
  avatar?: string;
  self: boolean;
  host: boolean;
  duplicateName: boolean;
  presence: Presence;
  call: CallStatus;
  /** One of the cameras on screen. `PartyClient.cameras` has the picture. */
  onCamera: boolean;
  speaking: boolean;
  /** Set while we can hear them. */
  sound?: { volume: number; muted: boolean };
  /** How the connection to them is doing. Never set for ourselves. */
  link?: LinkView;
  /** Reached only through the relays, so without camera or voice. */
  relayed?: boolean;
  /** Shown on the person for a moment. A new key shows it again. */
  reaction?: { emoji: string; key: string };
}

/** What the party is doing, worst first. `statusText` turns it into words. */
export type PartyStatus =
  | { kind: 'failed' }
  | { kind: 'retrying'; attempt: number; of: number }
  | { kind: 'connecting' }
  /** A guest with manual codes, whose reply has to reach the host. */
  | { kind: 'reply' }
  | { kind: 'missing'; title: string; site: string }
  /** We are the host and share no video. `site` is what the party's tab could share. */
  | { kind: 'noTab'; site?: string }
  | { kind: 'blocked' }
  | { kind: 'waiting'; people: string[] }
  | { kind: 'noVideo' }
  | { kind: 'alone' }
  | { kind: 'ready' }
  | { kind: 'playing'; notOpen: string[] }
  | { kind: 'paused'; positionMs: number; notOpen: string[] };

export interface PartyView {
  mode: 'relay' | 'manual';
  /** False until the host has let us in, and while the host is unreachable. */
  ready: boolean;
  isHost: boolean;
  status: PartyStatus;
  /** Whether `continue` would be accepted now. */
  canContinue: boolean;
  people: PersonView[];
  control: ControlMode;
  /** The link or code to copy. Missing with manual codes. */
  invite?: string;
  /** The code a guest with manual codes has to send back. */
  reply?: string;
  /** The video the others watch and we do not. Opened with a request to the background. */
  missing?: { url: string; title: string };
  call: CallStatus & {
    pushToTalk: boolean;
    /** Why the last attempt failed. `no-page`: there is no page to show that a camera is on. */
    problem?: CallProblem | 'no-page';
  };
  /** Why the connection failed. Can be about a friend while the party goes on. */
  problem?: TransportProblem;
  /** The connection details are worth showing without being asked for. */
  troubled: boolean;
}

/**
 * `left`: we did. `away`: the tab was closed for too long. `code`: the code cannot be used.
 * After `away` the party can be joined again.
 */
export type EndReason = 'removed' | 'version' | 'full' | 'left' | 'away' | 'code';

export type ToUi =
  | { type: 'view'; view: PartyView }
  /** The pictures of everyone who has one, by person. Apart because they are large. */
  | { type: 'faces'; faces: Record<string, string> }
  /** Messages not sent before on this port. */
  | { type: 'chat'; entries: ChatEntry[] }
  | { type: 'settings'; settings: Settings; profile: Profile | undefined; invalid?: boolean }
  | { type: 'devices'; devices: Devices; microphone?: string; camera?: string }
  | { type: 'log'; text: string }
  | { type: 'code'; code: string }
  | { type: 'replied'; error?: 'invalid-code' | 'code-already-used' | 'room-full' }
  | { type: 'ended'; reason: EndReason }
  // Only for `hop`
  | { type: 'signal'; channel: string; signal: Signal }
  | { type: 'capture'; channel: string; constraints: MediaStreamConstraints }
  | { type: 'captureMute'; channel: string; muted: boolean }
  | { type: 'release'; channel: string }
  | { type: 'enumerate' };

/** One reaction, ready to be drawn over the video. */
export interface ToReactions {
  emoji: string;
  /** Empty for our own. */
  name: string;
  color: string;
}

// From the chat to the script that placed it, through the page. Nothing here is private.

/** Whether the chat is open or folded into its tab. */
export const SIDEBAR_TOGGLE = 'openparty:sidebar-open';
/** Whether the chat has a video floating in Picture in Picture. */
export const SIDEBAR_FLOATING = 'openparty:sidebar-floating';
/** Whether the chat needs the whole page, for a dialog in its center. */
export const SIDEBAR_COVER = 'openparty:sidebar-cover';
/** The party is over and its last words were read. */
export const SIDEBAR_CLOSE = 'openparty:sidebar-close';
