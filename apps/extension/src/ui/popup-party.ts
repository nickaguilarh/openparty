import { t } from '../i18n.ts';
import type { EndReason, PersonView } from '../messages.ts';
import { POPUP_PORT } from '../messages.ts';
import { request } from '../requests.ts';
import { requestWithAccess } from './access.ts';
import { copyButton } from './copy.ts';
import { areGranted } from './devices.ts';
import { $, h } from './dom.ts';
import { PartyClient } from './party-client.ts';
import { type CurrentTab, showNotice } from './popup-start.ts';
import { pressTwice } from './press-twice.ts';
import { callText, personName, personState, problemText, statusText } from './status.ts';

/** The popup during a party. `onEnded` runs when it is over, however that happens. */
export function connectParty(
  tab: CurrentTab | undefined,
  onEnded: (reason: EndReason | undefined) => void,
): void {
  const client = new PartyClient(POPUP_PORT, () => onEnded(undefined));
  const here = tab ? { tabId: tab.id } : {};

  const person = (each: PersonView, inCall: boolean) => {
    const item = h(
      'li',
      {},
      h('b', {}, personName(each)),
      h('span', { className: 'state' }, personState(each, inCall)),
    );
    item.style.setProperty('--c', each.color);
    return item;
  };
  const draw = () => {
    const { view } = client;
    if (!view) return;
    const { status, call, missing } = view;
    const { text, detail } = statusText(view);
    if ($('status').textContent !== text) $('status').textContent = text;
    $('status-detail').textContent = detail ?? '';
    $('open-video').hidden = !missing;
    const site = missing ? new URL(missing.url).hostname : tab?.url.hostname;
    if (missing) $('open-video').textContent = t('openVideo', new URL(missing.url).hostname);
    const offers = status.kind === 'noTab' && tab !== undefined;
    $('use-tab').hidden = !offers;
    if (offers) $('use-tab').textContent = t('shareVideo', tab.url.hostname);
    $('access-hint').hidden = !missing && !offers;
    $('access-hint').textContent = site ? t('siteOnly', site) : '';
    $('reply').hidden = status.kind !== 'reply';
    $<HTMLTextAreaElement>('reply-code').value = view.reply ?? '';
    $('people').replaceChildren(...view.people.map((each) => person(each, call.inCall)));
    for (const [id, on] of [
      ['mic', call.mic],
      ['camera', call.camera],
    ] as const) {
      $<HTMLButtonElement>(id).ariaPressed = String(on);
      $<HTMLButtonElement>(id).disabled = !view.ready;
    }
    $('invite-copy').hidden = !view.invite;
    if (call.problem) showNotice(t(callText[call.problem]));
    else showNotice(view.problem ? t(problemText[view.problem]) : '');
  };
  client.on('view', draw);
  client.on('ended', ({ reason }) => onEnded(reason));

  const toggleDevice = async (type: 'mic' | 'camera') => {
    const { call } = client.view ?? {};
    // Safari opens devices in the chat, and asks there.
    if (import.meta.env.BROWSER === 'safari') await request({ type: 'showTab' });
    else if (!call?.[type]) {
      const kinds = ['microphone' as const, ...(type === 'camera' ? ['camera' as const] : [])];
      // The question of the browser would close the popup.
      if (!(await areGranted(kinds))) {
        await request({ type: 'askDevices' });
        return;
      }
    }
    client.send({ type });
  };
  $('mic').addEventListener('click', () => void toggleDevice('mic'));
  $('camera').addEventListener('click', () => void toggleDevice('camera'));
  copyButton($('invite-copy'), () => client.view?.invite);
  copyButton($('reply-copy'), () => client.view?.reply);
  pressTwice(
    $<HTMLButtonElement>('leave'),
    (asking) => {
      $('leave').textContent = t(asking ? 'confirmLeave' : 'leave');
    },
    () => client.send({ type: 'leave' }),
  );
  const go = async (asking: ReturnType<typeof request>, site: string) => {
    const reply = await asking;
    if (reply.ok) window.close();
    else showNotice(reply.error === 'access' ? t('accessDenied', site) : t('startFailed'));
  };
  $('show-tab').addEventListener('click', () => void go(request({ type: 'showTab' }), ''));
  $('open-video').addEventListener('click', () => {
    const { missing } = client.view ?? {};
    if (!missing) return;
    const url = new URL(missing.url);
    void go(requestWithAccess(url, { type: 'openVideo', ...here }), url.hostname);
  });
  $('use-tab').addEventListener('click', () => {
    if (!tab) return;
    void go(requestWithAccess(tab.url, { type: 'useTab', tabId: tab.id }), tab.url.hostname);
  });
}
