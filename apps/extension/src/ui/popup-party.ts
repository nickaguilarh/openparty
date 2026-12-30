import { browser } from 'wxt/browser';
import { t } from '../i18n.ts';
import type { EndReason, PartyStatus, PersonView } from '../messages.ts';
import { POPUP_PORT } from '../messages.ts';
import { request } from '../requests.ts';
import { loadSession, type Session } from '../session.ts';
import { requestWithAccess } from './access.ts';
import { copyButton } from './copy.ts';
import { areGranted } from './devices.ts';
import { $, h } from './dom.ts';
import { PartyClient } from './party-client.ts';
import { faceElement } from './people.ts';
import { type CurrentTab, showNotice } from './popup-start.ts';
import { pressTwice } from './press-twice.ts';
import { callText, personName, personState, problemText, statusText } from './status.ts';

/** With these there is no party to show yet. */
const isOutside = (kind: PartyStatus['kind']): boolean =>
  ['failed', 'retrying', 'connecting', 'reply'].includes(kind);

const count = (people: number): string =>
  people === 1 ? t('onePerson') : t('peopleCount', people);

/** The popup during a party. `onEnded` runs when it is over, however that happens. */
export function connectParty(
  tab: CurrentTab | undefined,
  onEnded: (reason: EndReason | undefined) => void,
): void {
  const client = new PartyClient(POPUP_PORT, () => onEnded(undefined));
  const here = tab ? { tabId: tab.id } : {};

  let session: Session | undefined;
  let drawn = '';
  let noticed = '';

  const person = (each: PersonView, inCall: boolean) => {
    const name = personName(each);
    const state = personState(each, inCall);
    // Being ready is the usual, and needs no words on screen.
    const usual = each.presence === 'ready' && !each.relayed;
    const item = h(
      'li',
      { className: each.presence === 'ready' ? '' : 'waiting' },
      h('span', { className: 'figure', ariaHidden: 'true' }, faceElement({ ...each, name })),
      h('span', { title: name }, name),
      h('span', { className: usual ? 'only-read' : 'state', title: state }, state),
    );
    item.style.setProperty('--c', each.color);
    return item;
  };
  /** Only when they change, because the party reports much more often than that. */
  const drawPeople = (people: PersonView[], inCall: boolean) => {
    const key = JSON.stringify([
      inCall,
      people.map((each) => [
        personName(each),
        each.color,
        each.avatar,
        each.presence,
        each.relayed,
      ]),
    ]);
    if (key === drawn) return;
    drawn = key;
    $('people').ariaLabel = count(people.length);
    $('people').replaceChildren(...people.map((each) => person(each, inCall)));
  };
  const setText = (id: string, text: string) => {
    if ($(id).textContent !== text) $(id).textContent = text;
    $(id).hidden = text === '';
  };
  const draw = () => {
    const { view } = client;
    if (!view || client.ended) return;
    const { status, call, missing, people } = view;
    const outside = isOutside(status.kind);
    const offers = status.kind === 'noTab' && tab?.hasVideo === true;
    const asks = missing !== undefined || offers;
    const { text, detail = '' } = statusText(view);
    setText('status', text);
    // The next line says it better than that everyone is at the same moment.
    const plain = status.kind === 'playing' && status.notOpen.length === 0;
    setText('status-detail', plain || offers ? '' : detail);
    const watching = [session?.video?.title, count(people.length)].filter(Boolean).join(' · ');
    setText('watching', outside || asks ? '' : watching);

    $('now').classList.toggle('lit', asks);
    $('open-video').hidden = !missing;
    const site = missing ? new URL(missing.url).hostname : tab?.url.hostname;
    if (missing) $('open-video').textContent = t('openVideo', new URL(missing.url).hostname);
    $('use-tab').hidden = !offers;
    if (offers) $('use-tab').textContent = t('shareVideo', tab.url.hostname);
    $('access-hint').hidden = !asks;
    $('access-hint').textContent = site ? t('siteOnly', site) : '';
    $('reply').hidden = status.kind !== 'reply';
    const reply = $<HTMLTextAreaElement>('reply-code');
    if (reply.value !== (view.reply ?? '')) reply.value = view.reply ?? '';
    drawPeople(outside ? [] : people, call.inCall);
    for (const [id, on] of [
      ['mic', call.mic],
      ['camera', call.camera],
    ] as const) {
      $<HTMLButtonElement>(id).ariaPressed = String(on);
      $<HTMLButtonElement>(id).disabled = !view.ready;
    }
    $('retry').hidden = status.kind !== 'failed';
    $('show-tab').hidden = asks || status.kind === 'failed' || session?.tabId === undefined;
    $('invite-copy').hidden = !view.invite;
    const problem = call.problem
      ? t(callText[call.problem])
      : view.problem
        ? t(problemText[view.problem])
        : '';
    // What went wrong with a button here stays until there is something else to say.
    if (problem !== noticed) showNotice(problem);
    noticed = problem;
  };
  // The background keeps what the party watches, and in which tab.
  const readSession = async () => {
    session = await loadSession();
    draw();
  };
  browser.storage.onChanged.addListener((_, area) => {
    if (area === 'session') void readSession();
  });
  void readSession();
  client.on('view', draw);
  client.on('ended', ({ reason }) => onEnded(reason));

  const toggleDevice = async (type: 'mic' | 'camera') => {
    const { call } = client.view ?? {};
    if (import.meta.env.BROWSER === 'safari') {
      // Safari opens devices in the chat, and asks there. Going there closes the popup.
      client.send({ type });
      if (!call?.[type]) await request({ type: 'showTab' });
      return;
    }
    if (!call?.[type]) {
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
      const text = $('leave').querySelector('span');
      if (text) text.textContent = t(asking ? 'confirmLeave' : 'leave');
      $('leave').classList.toggle('asking', asking);
    },
    () => client.send({ type: 'leave' }),
  );
  const go = async (asking: ReturnType<typeof request>, site: string) => {
    const reply = await asking;
    if (reply.ok) window.close();
    else showNotice(reply.error === 'access' ? t('accessDenied', site) : t('startFailed'));
  };
  $('retry').addEventListener('click', () => client.send({ type: 'retry' }));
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
