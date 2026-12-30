import type { Link, Member, TransportProblem } from '@openparty/p2p';
import { linkLevel } from '@openparty/p2p';
import type { LinkView, PartyStatus, PersonView } from '../messages.ts';
import { seatColors } from '../ui/people.ts';
import type { Controller } from './controller.ts';
import { MAX_RETRIES } from './retries.ts';

/** The party, as far as describing it needs. */
export type Described = Pick<
  Controller,
  'party' | 'call' | 'mode' | 'blocked' | 'page' | 'missingVideo' | 'needsTab' | 'offer' | 'retries'
>;

/** What only the page with the party knows about people. */
export interface Around {
  links: ReadonlyMap<string, Link>;
  shown: readonly string[];
  speaking: ReadonlySet<string>;
  reactions: ReadonlyMap<string, { emoji: string; key: string }>;
  soundOf: (id: string) => { volume: number; muted: boolean } | undefined;
}

export function linkView(link: Link, member: Member, inCall: boolean): LinkView {
  const { rttMs, loss, height } = link;
  const video = member.call.camera ? (height ?? 'voice') : 'off';
  return {
    level: linkLevel(link),
    ms: rttMs,
    loss: Math.round(loss * 100),
    ...(inCall && member.call.inCall ? { video } : {}),
  };
}

export function describePeople({ party, call }: Described, around: Around): PersonView[] {
  const names = party.members.map((member) => member.profile?.nickname.toLowerCase());
  const colors = seatColors(party.members.map((member) => member.profile?.color));
  return party.members.map((member, index) => {
    const name = member.profile?.nickname;
    const link = around.links.get(member.id);
    const sound = around.soundOf(member.id);
    const reaction = around.reactions.get(member.id);
    return {
      id: member.id,
      name: name ?? '',
      color: colors[index] ?? '',
      self: member.id === party.selfId,
      host: member.id === party.hostId,
      duplicateName:
        name !== undefined && names.filter((other) => other === name.toLowerCase()).length > 1,
      presence: member.presence,
      call: member.call,
      onCamera: around.shown.includes(member.id),
      speaking: around.speaking.has(member.id),
      ...(sound ? { sound } : {}),
      ...(link ? { link: linkView(link, member, call.status.inCall) } : {}),
      ...(party.transport.viaRelays(member.id) ? { relayed: true } : {}),
      ...(reaction ? { reaction } : {}),
    };
  });
}

/** True when there is no party to show, only the reason why. */
export function hasFailed({ party, retries }: Described, problem?: TransportProblem): boolean {
  if (retries.current || problem === undefined) return false;
  return !party.ready || (party.members.length < 2 && problem !== 'connect-failed');
}

export function describeStatus(
  controller: Described,
  problem: TransportProblem | undefined,
  hasReply: boolean,
): PartyStatus {
  const { party, retries, missingVideo, needsTab, offer, blocked, page } = controller;
  if (hasFailed(controller, problem)) return { kind: 'failed' };
  if (retries.current) return { kind: 'retrying', attempt: retries.current, of: MAX_RETRIES };
  if (!party.ready) return { kind: hasReply ? 'reply' : 'connecting' };
  if (missingVideo) {
    return { kind: 'missing', title: missingVideo.title, site: missingVideo.url.hostname };
  }
  if (needsTab) return { kind: 'noTab', ...(offer ? { site: offer.hostname } : {}) };
  if (blocked) return { kind: 'blocked' };
  const { playback, waitingFor = [] } = party.target ?? {};
  if (waitingFor.length > 0) return { kind: 'waiting', people: waitingFor };
  const { members } = party;
  if (page && members.find(({ id }) => id === party.selfId)?.presence === 'no-video') {
    return { kind: 'noVideo' };
  }
  if (members.length === 1) return { kind: 'alone' };
  if (!playback) return { kind: 'ready' };
  const notOpen = members.filter((each) => each.presence === 'no-video').map(({ id }) => id);
  return playback.paused
    ? { kind: 'paused', positionMs: playback.positionMs, notOpen }
    : { kind: 'playing', notOpen };
}

/** For the connection report, which is read in English. */
const routeText = { direct: ', direct', turn: ', via TURN', unknown: '' };

/** Friends are numbered, so the report can be shared without their names. */
export function connectionReport(
  { party, network, log }: Pick<Controller, 'party' | 'network' | 'log'>,
  links: ReadonlyMap<string, Link>,
): string {
  const friends = party.members
    .filter(({ id }) => id !== party.selfId)
    .map(({ id }, index) => {
      const link = links.get(id);
      const state = link
        ? `${link.rttMs} ms, ${Math.round(link.loss * 100)} % loss${routeText[link.route ?? 'unknown']}`
        : party.transport.viaRelays(id)
          ? 'through the relays, no camera or voice'
          : 'not measured yet';
      return `friend ${index + 1}: ${state}`;
    });
  return [network, ...party.transport.diagnostics(), ...friends, '', ...log].join('\n');
}
