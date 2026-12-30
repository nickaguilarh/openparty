import { decodeInvite, type Profile, profileSchema } from '@openparty/protocol';
import { parseWebUrl, siteFor } from '../adapters/registry.ts';
import { t } from '../i18n.ts';
import { COLORS, saveProfile } from '../profile/store.ts';
import { type Reply, request } from '../requests.ts';
import type { Session } from '../session.ts';
import { requestWithAccess } from './access.ts';
import { $ } from './dom.ts';

export interface CurrentTab {
  id: number;
  url: URL;
}

interface Start {
  /** Missing where we cannot be, such as a new tab. */
  tab: CurrentTab | undefined;
  profile: Profile | undefined;
  /** The party we left by closing its tab. */
  saved: Session | undefined;
  /** We are joining a party, which may need a video opened from here. */
  onJoined: () => void;
}

export function showNotice(text: string): void {
  $('notice').textContent = text;
  $('notice').hidden = text === '';
}

/** The popup without a party: start one here, join with an invite, or go back to the last one. */
export function connectStart({ tab, profile, saved, onJoined }: Start): void {
  const nickname = $<HTMLInputElement>('nickname');
  const code = $<HTMLInputElement>('code');
  const start = $<HTMLButtonElement>('start');
  const manual = $<HTMLButtonElement>('start-manual');
  const join = $<HTMLButtonElement>('join');
  let validCode: string | undefined;

  /** False when the nickname is missing. Does not wait, so a click can still ask for a site. */
  const keepProfile = (): boolean => {
    const color = profile?.color ?? COLORS[Math.floor(Math.random() * COLORS.length)];
    const next = profileSchema.safeParse({ ...profile, color, nickname: nickname.value }).data;
    if (!next) {
      nickname.reportValidity();
      nickname.focus();
      return false;
    }
    void saveProfile(next);
    return true;
  };
  // The party appears beside the video, so there is nothing left to do here.
  const close = () => window.close();
  const finish = async (asking: Promise<Reply>, onDone: () => void, site = '') => {
    start.disabled = manual.disabled = join.disabled = true;
    const reply = await asking;
    if (reply.ok) return onDone();
    start.disabled = manual.disabled = !tab;
    join.disabled = !validCode;
    showNotice(reply.error === 'access' ? t('accessDenied', site) : t('startFailed'));
  };

  nickname.value = profile?.nickname ?? '';
  const begin = (mode: 'relay' | 'manual') => {
    if (!tab || !keepProfile()) return;
    const asking = requestWithAccess(tab.url, { type: 'start', tabId: tab.id, mode });
    void finish(asking, close, tab.url.hostname);
  };
  start.addEventListener('click', () => begin('relay'));
  manual.addEventListener('click', () => begin('manual'));

  const checkCode = async () => {
    const text = code.value.trim();
    const invite = await decodeInvite(text);
    if (text !== code.value.trim()) return;
    validCode = invite && invite.kind !== 'answer' ? text : undefined;
    join.disabled = !validCode;
    if (!text || validCode) showNotice('');
    else showNotice(t(invite ? 'answerInstead' : 'badCode'));
  };
  code.addEventListener('input', () => void checkCode());
  $('setup').addEventListener('submit', (event) => {
    event.preventDefault();
    if (!validCode || !keepProfile()) return;
    const tabId = tab?.id;
    const here = tabId === undefined ? {} : { tabId };
    void finish(request({ type: 'join', code: validCode, ...here }), onJoined);
  });

  // An invite page has the code after `#`, which never reaches the page's server.
  const invited = tab && tab.url.hash.length > 1 ? tab.url.hash.slice(1) : '';
  void decodeInvite(invited).then((invite) => {
    if (!invite) return;
    $('site').textContent = t('popupInvite');
    start.hidden = manual.hidden = $('manual-hint').hidden = $('site-only').hidden = true;
    code.value = invited;
    join.classList.add('main');
    void checkCode();
  });
  if (tab) {
    const site = siteFor(tab.url);
    const name = site.id === 'generic' ? tab.url.hostname : site.name;
    const shown = site.status === 'experimental' ? t('siteExperimental', name) : name;
    $('site').textContent = t('popupSite', shown);
    $('site-only').textContent = t('siteOnly', tab.url.hostname);
  } else {
    $('site').textContent = t('popupNoVideo');
    start.hidden = manual.hidden = $('manual-hint').hidden = true;
    join.classList.add('main');
  }
  start.disabled = manual.disabled = !tab;

  $('saved').hidden = !saved;
  if (!saved) return;
  const { video } = saved;
  const url = parseWebUrl(video?.url);
  $('saved-text').textContent = video ? t('partyWatches', video.title || url?.hostname || '') : '';
  $('resume').addEventListener('click', () => {
    const message = { type: 'resume' as const, ...(tab ? { tabId: tab.id } : {}) };
    if (url) void finish(requestWithAccess(url, message), close, url.hostname);
    else void finish(request(message), onJoined);
  });
  $('forget').addEventListener('click', async () => {
    await request({ type: 'forget' });
    $('saved').hidden = true;
  });
}
