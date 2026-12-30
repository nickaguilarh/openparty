import type { CallProblem, TransportProblem } from '@openparty/p2p';
import { type MessageKey, t } from '../i18n.ts';
import type { EndReason, PartyView, PersonView } from '../messages.ts';

export const presenceText = {
  ready: 'presenceReady',
  buffering: 'presenceBuffering',
  ad: 'presenceAd',
  'no-video': 'presenceNoVideo',
} as const satisfies Record<PersonView['presence'], MessageKey>;

export const problemText = {
  'relay-failed': 'problemRelay',
  'connect-failed': 'problemConnect',
  'room-full': 'problemFull',
  'wrong-password': 'problemPassword',
} as const satisfies Record<TransportProblem, MessageKey>;

export const callText = {
  permission: 'callPermission',
  'no-device': 'callNoDevice',
  failed: 'callFailed',
  'no-page': 'callNoPage',
} as const satisfies Record<CallProblem | 'no-page', MessageKey>;

export const endText = {
  removed: 'endedRemoved',
  version: 'endedVersion',
  full: 'problemFull',
  left: 'endedLeft',
  away: 'endedAway',
  code: 'badCode',
} as const satisfies Record<EndReason, MessageKey>;

export const personName = ({ self, name }: Pick<PersonView, 'self' | 'name'>): string =>
  self ? t('you') : name || t('connecting');

export const clock = (ms: number): string => {
  const seconds = Math.floor(ms / 1000);
  const parts = [Math.floor(seconds / 60) % 60, seconds % 60];
  const hours = Math.floor(seconds / 3600);
  if (hours > 0) parts.unshift(hours);
  return parts.map((part, index) => (index ? String(part).padStart(2, '0') : part)).join(':');
};

/** What a person is doing. Being without a camera matters once the video itself is fine. */
export function personState({ presence, relayed }: PersonView, inCall: boolean): string {
  if (!relayed || presence !== 'ready') return t(presenceText[presence]);
  return t(inCall ? 'cannotHearYou' : 'noCamera');
}

/** The status in words: a title, and what it means or what to do. */
export function statusText({
  status,
  people,
  mode,
}: Pick<PartyView, 'status' | 'people' | 'mode'>): { text: string; detail?: string } {
  const named = (ids: string[]) =>
    people
      .filter(({ id }) => ids.includes(id))
      .map(personName)
      .join(', ');
  const notOpen = (ids: string[]) =>
    ids.length > 0 ? { detail: t('statusNotOpen', named(ids)) } : undefined;
  switch (status.kind) {
    case 'failed':
      return { text: t('statusFailed') };
    case 'retrying':
      return { text: t('statusConnecting'), detail: t('retrying', status.attempt, status.of) };
    case 'connecting':
      return { text: t('statusConnecting') };
    case 'reply':
      return { text: t('replyTitle'), detail: t('replyText') };
    case 'missing':
      return { text: t('statusMissing'), detail: t('partyWatches', status.title || status.site) };
    case 'noTab':
      return { text: t('statusNoTab'), detail: t('statusNoTabText') };
    case 'blocked':
      return { text: t('statusBlocked') };
    case 'waiting': {
      const own = people.some(({ id, self }) => self && status.people.includes(id));
      return {
        text: own ? t('statusWaitingYou') : t('statusWaiting', named(status.people)),
        detail: t('statusWaitingText'),
      };
    }
    case 'noVideo':
      return { text: t('statusNoVideo') };
    case 'alone':
      return mode === 'manual'
        ? { text: t('statusManual'), detail: t('statusManualText') }
        : { text: t('statusAlone'), detail: t('inviteText') };
    case 'ready':
      return { text: t('statusPaused') };
    case 'playing':
      return {
        text: t('statusPlaying'),
        ...(notOpen(status.notOpen) ?? { detail: t('statusPlayingText') }),
      };
    case 'paused':
      return {
        text: t('statusPaused'),
        ...(notOpen(status.notOpen) ?? {
          detail: t('statusPausedText', clock(status.positionMs)),
        }),
      };
  }
}

/** Whoever hears nothing in a call would think it is a fault, so it is explained. */
export function relayNote({ people, call }: PartyView): string | undefined {
  const names = people.filter((person) => person.relayed).map(personName);
  if (!call.inCall || names.length === 0) return undefined;
  return t(names.length > 1 ? 'relayNoteMany' : 'relayNoteOne', names.join(', '));
}

/**
 * How the top of the chat looks. `now`: one line, with the people below. `lit`: the lit screen
 * with the people in front of it. `plain`: only what has to be done next.
 */
export type Look = 'now' | 'lit' | 'plain';

export function lookOf({ status, mode }: Pick<PartyView, 'status' | 'mode'>): Look {
  switch (status.kind) {
    case 'failed':
      return 'plain';
    case 'alone':
      return mode === 'manual' ? 'plain' : 'lit';
    case 'connecting':
    case 'retrying':
    case 'reply':
    case 'missing':
    case 'noTab':
      return 'lit';
    default:
      return 'now';
  }
}

/** Like `statusText`, for the chat. `moved`: we were already watching another video together. */
export function chatStatus(view: PartyView, moved: boolean): { text: string; detail?: string } {
  const { status, people } = view;
  const usual = statusText(view);
  const count = t('peopleCount', people.length);
  switch (status.kind) {
    case 'connecting':
    case 'retrying':
      // Someone we already know is there, so this is not the first time.
      return people.length > 1 ? { ...usual, text: t('statusReturning') } : usual;
    case 'missing':
      return moved ? { ...usual, text: t('statusMoved') } : usual;
    case 'ready':
      return { ...usual, detail: count };
    case 'playing':
      return status.notOpen.length > 0 ? usual : { ...usual, detail: count };
    case 'paused':
      return status.notOpen.length > 0
        ? usual
        : { text: t('statusPausedText', clock(status.positionMs)), detail: count };
    default:
      return usual;
  }
}
