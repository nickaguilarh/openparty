import { browser } from 'wxt/browser';
import { t, translatePage } from '../../src/i18n.ts';
import {
  type FromSidebar,
  type PartyView,
  presenceText,
  SIDEBAR_FLOATING,
  SIDEBAR_PORT,
  SIDEBAR_TOGGLE,
  type ToSidebar,
} from '../../src/messages.ts';
import { $, h } from '../../src/ui/dom.ts';
import { connectFloatingView } from '../../src/ui/floating-view.ts';
import { bars, levelText } from '../../src/ui/link.ts';
import { ChatList, connectChatForm, faceElement } from '../../src/ui/people.ts';
import { reactionPicker } from '../../src/ui/reactions.ts';

translatePage();
const port = browser.runtime.connect({ name: SIDEBAR_PORT });
const send = (message: FromSidebar) => port.postMessage(message);
const chat = new ChatList($('chat'));
const input = $<HTMLFormElement>('form').elements.namedItem('text') as HTMLInputElement;
let open = false;
let seen = 0;
let view: PartyView | undefined;

$('chat').ariaLabel = t('chat');
const cameras = $<HTMLVideoElement>('cameras');
const floating = connectFloatingView(
  $<HTMLButtonElement>('float'),
  send,
  (active) => window.parent.postMessage({ [SIDEBAR_FLOATING]: active }, '*'),
  cameras,
  () => render(),
);
const mic = $<HTMLButtonElement>('mic');
const camera = $<HTMLButtonElement>('camera');
const leave = $<HTMLButtonElement>('leave');
let leaving: ReturnType<typeof setTimeout> | undefined;

/** Leaving takes two presses: this button is right over the film. */
function askToLeave(asking: boolean) {
  clearTimeout(leaving);
  leaving = asking ? setTimeout(() => askToLeave(false), 4000) : undefined;
  const text = leave.querySelector('span') as HTMLSpanElement;
  text.textContent = asking ? t('confirmLeave') : '';
  leave.classList.toggle('asking', asking);
  leave.ariaLabel = asking ? t('confirmLeave') : t('leave');
}

function render() {
  const messages = view?.chat ?? [];
  $('bubble').hidden = open;
  $('open').ariaExpanded = String(open);
  $('panel').hidden = !open;
  if (open) seen = messages.length;
  const unread = Math.max(0, messages.length - seen);
  $('unread').hidden = unread === 0;
  $('unread').textContent = String(Math.min(unread, 99));
  $('open').ariaLabel = unread ? t('openChatUnread', unread) : t('openChat');
  if (!view) return;
  const { call } = view;
  mic.disabled = camera.disabled = !call.ready;
  mic.ariaPressed = String(call.mic);
  mic.ariaLabel = call.inCall ? t('microphone') : t('joinCall');
  camera.ariaPressed = String(call.camera);
  if ($('status').textContent !== view.status.text) $('status').textContent = view.status.text;
  $('continue').hidden = !view.status.canContinue;
  // Faces are either in the picture of the cameras or drawn as figures.
  const filmed = cameras.srcObject !== null && view.people.some((person) => person.camera);
  cameras.hidden = !filmed;
  const figures = view.people.filter((person) => !(filmed && person.camera));
  $('people').classList.toggle('only-read', figures.length === 0);
  $('people').replaceChildren(
    ...figures.map((person) => {
      const figure = h('i', { className: person.presence === 'ready' ? '' : 'low' });
      figure.style.setProperty('--c', person.color);
      figure.append(faceElement(person));
      return h('span', {}, figure, person.link && bars(person.link.level));
    }),
  );
  $('people').ariaLabel = view.people
    .map((person) => {
      const state = t('peopleState', person.name, t(presenceText[person.presence]));
      const signal = person.link && t('signalOf', person.name, t(levelText[person.link.level]));
      return signal ? `${state}, ${signal}` : state;
    })
    .join(', ');
  chat.update(messages, view.people);
}

/** Remembered, so the chat comes back as you left it, also after the page reloads it. */
const OPEN_KEY = 'chatOpen';

function setOpen(next: boolean) {
  open = next;
  // Only the size request leaves this frame. It contains nothing private.
  window.parent.postMessage({ [SIDEBAR_TOGGLE]: open }, '*');
  floating.setOpen(open);
  render();
}

/** A press moves the focus with it. Opening on its own never takes it from the film. */
function press(next: boolean) {
  setOpen(next);
  void browser.storage.local.set({ [OPEN_KEY]: next });
  if (next) input.focus();
  else $('open').focus();
}

mic.addEventListener('click', () => send({ type: 'mic' }));
camera.addEventListener('click', () => send({ type: 'camera' }));
$('window').addEventListener('click', () => send({ type: 'show' }));
leave.addEventListener('click', () => {
  if (leaving === undefined) return askToLeave(true);
  askToLeave(false);
  send({ type: 'leave' });
});
askToLeave(false);
$('open').addEventListener('click', () => press(true));
$('close').addEventListener('click', () => press(false));
$('continue').addEventListener('click', () => send({ type: 'continue' }));
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && open) press(false);
});
$('reaction-picker').append(reactionPicker((emoji) => send({ type: 'reaction', emoji })));
connectChatForm($<HTMLFormElement>('form'), (text) => send({ type: 'chat', text }));
port.onMessage.addListener((message: ToSidebar) => {
  if (message.type === 'signal') {
    void floating.receive(message.signal);
    return;
  }
  view = message.view;
  render();
});
port.onDisconnect.addListener(() => {
  document.body.hidden = true;
});
render();
void browser.storage.local.get(OPEN_KEY).then((stored) => setOpen(stored[OPEN_KEY] !== false));
