import { decodeInvite, type Profile, profileSchema } from '@openparty/protocol';
import { browser } from 'wxt/browser';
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
  /** False only when we are sure that there is nothing to watch. */
  hasVideo: boolean;
}

interface Start {
  /** Missing where we cannot be, such as a new tab. */
  tab: CurrentTab | undefined;
  profile: Profile | undefined;
  /** What was in the invite field when the popup last closed. */
  draft: string;
  /** The party we left by closing its tab. */
  saved: Session | undefined;
  /** We are joining a party, which may need a video opened from here. */
  onJoined: () => void;
}

/** Holds an invite, so like the party itself it stays in the memory of the browser. */
const DRAFT = 'draft';
export async function loadDraft(): Promise<string> {
  const draft = (await browser.storage.session.get(DRAFT))[DRAFT];
  return typeof draft === 'string' ? draft : '';
}
const saveDraft = (text: string): Promise<void> =>
  text ? browser.storage.session.set({ [DRAFT]: text }) : browser.storage.session.remove(DRAFT);

const LOOK_MS = 500;
/** Runs in the page. Frames and custom elements can hide a video that we cannot see from here. */
const looksEmpty = () =>
  document.readyState === 'complete' &&
  !document.querySelector('video, iframe, frame, object, embed') &&
  ![...document.querySelectorAll('*')].some((element) => element.localName.includes('-'));

/** Opening the popup is enough to look at the tab once, without access to the site. */
export async function mayHaveVideo(tabId: number, url: URL): Promise<boolean> {
  if (siteFor(url).id !== 'generic') return true;
  const looking = browser.scripting
    .executeScript({ target: { tabId }, func: looksEmpty, injectImmediately: true })
    .then(([found]) => found?.result !== true)
    .catch(() => true);
  // A page that is busy does not answer.
  const late = new Promise<boolean>((resolve) => setTimeout(resolve, LOOK_MS, true));
  return Promise.race([looking, late]);
}

function showAlert(id: string, text: string): void {
  const line = $(id).querySelector('span');
  if (line) line.textContent = text;
  $(id).hidden = text === '';
}
export const showNotice = (text: string): void => showAlert('notice', text);

/** The popup without a party: start one here, join with an invite, or go back to the last one. */
export function connectStart({ tab, profile, draft, saved, onJoined }: Start): void {
  const nickname = $<HTMLInputElement>('nickname');
  const code = $<HTMLInputElement>('code');
  const buttons = ['start', 'start-manual', 'join', 'resume', 'forget'].map((id) =>
    $<HTMLButtonElement>(id),
  );
  const color = profile?.color ?? COLORS[Math.floor(Math.random() * COLORS.length)];

  /** False when the nickname is missing. Does not wait, so a click can still ask for a site. */
  const keepProfile = (): boolean => {
    const next = profileSchema.safeParse({ ...profile, color, nickname: nickname.value }).data;
    if (next) void saveProfile(next);
    return next !== undefined;
  };
  const isNamed = (): boolean => {
    if (keepProfile()) return true;
    // Only spaces would not count as missing.
    nickname.value = nickname.value.trim();
    nickname.reportValidity();
    nickname.focus();
    return false;
  };
  // The party appears beside the video, so there is nothing left to do here.
  const close = () => window.close();
  const finish = async (asking: Promise<Reply>, onDone: () => void, site = '') => {
    showNotice('');
    for (const button of buttons) button.disabled = true;
    const reply = await asking;
    for (const button of buttons) button.disabled = false;
    if (reply.ok) return onDone();
    showNotice(reply.error === 'access' ? t('accessDenied', site) : t('startFailed'));
  };

  // The popup can close at any moment, and what was typed must still be there.
  nickname.value = profile?.nickname ?? '';
  nickname.oninput = keepProfile;

  const canStart = tab?.hasVideo === true;
  const begin = (mode: 'relay' | 'manual') => {
    if (!tab || !isNamed()) return;
    const asking = requestWithAccess(tab.url, { type: 'start', tabId: tab.id, mode });
    void finish(asking, close, tab.url.hostname);
  };
  $('setup').onsubmit = (event) => {
    event.preventDefault();
    if (!$('start-here').hidden) begin('relay');
    else if (isNamed()) code.focus();
  };
  $('start-manual').onclick = () => begin('manual');

  const showCodeError = (text: string) => {
    showAlert('code-notice', text);
    code.ariaInvalid = text ? 'true' : null;
  };
  /** The code if it can be used to join. Otherwise says why not. */
  const checkCode = async (): Promise<string | undefined> => {
    const text = code.value.trim();
    const invite = await decodeInvite(text);
    if (text !== code.value.trim()) return undefined;
    const usable = invite !== undefined && invite.kind !== 'answer';
    if (usable) showCodeError('');
    else if (!text) showCodeError(t('noCode'));
    else showCodeError(t(invite ? 'answerInstead' : 'badCode'));
    return usable ? text : undefined;
  };
  code.placeholder = t('pasteHere');
  code.oninput = (event) => {
    showCodeError('');
    void saveDraft(code.value.trim());
    // While someone types, the code is not wrong yet.
    if ((event as InputEvent).inputType === 'insertFromPaste') void checkCode();
  };
  $('join-form').onsubmit = async (event) => {
    event.preventDefault();
    if (!isNamed()) return;
    const usable = await checkCode();
    if (!usable) return code.focus();
    const here = tab ? { tabId: tab.id } : {};
    await finish(request({ type: 'join', code: usable, ...here }), () => {
      void saveDraft('');
      onJoined();
    });
  };

  // An invite page has the code after `#`, which never reaches the page's server.
  const hash = tab?.url.hash.slice(1) ?? '';
  const invited = /^op1\w\./.test(hash);
  code.value = invited ? hash : draft;
  showCodeError('');
  if (code.value) void checkCode();

  const offersStart = canStart && !invited;
  $('start-here').hidden = $('or-join').hidden = $('start-manual').hidden = !offersStart;
  $('join').classList.toggle('main', !offersStart);
  const site = tab && siteFor(tab.url);
  if (invited) $('site').textContent = t('popupInvite');
  else if (!offersStart) $('site').textContent = t('popupNoVideo');
  else if (site?.status === 'experimental') {
    $('site').textContent = t('popupSite', t('siteExperimental', site.name));
  } else $('site').textContent = '';
  $('site').hidden = !$('site').textContent;
  $('site-only').textContent = tab ? t('siteOnly', tab.url.hostname) : '';

  // Going back comes first, unless the person has just opened another invite.
  $('saved').hidden = !saved;
  $('fresh').hidden = saved !== undefined && !invited;
  if (!saved) return;
  const { video } = saved;
  const url = parseWebUrl(video?.url);
  const where = url && t('savedWhere', video?.title || url.hostname, url.hostname);
  $('saved-text').textContent = [where, t('savedHost')].filter(Boolean).join(' ');
  $('resume').onclick = () => {
    const message = { type: 'resume' as const, ...(tab ? { tabId: tab.id } : {}) };
    if (url) void finish(requestWithAccess(url, message), close, url.hostname);
    else void finish(request(message), onJoined);
  };
  $('forget').onclick = async () => {
    await request({ type: 'forget' });
    showNotice('');
    $('saved').hidden = true;
    $('fresh').hidden = false;
    nickname.focus();
  };
}
