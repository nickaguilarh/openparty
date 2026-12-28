import { browser } from 'wxt/browser';
import { t, translatePage } from '../../src/i18n.ts';
import {
  type FromSidebar,
  type PartyView,
  presenceText,
  SIDEBAR_PORT,
  SIDEBAR_TOGGLE,
  type ToSidebar,
} from '../../src/messages.ts';
import { $, h } from '../../src/ui/dom.ts';
import { ChatList, connectChatForm, faceElement } from '../../src/ui/people.ts';

translatePage();
const port = browser.runtime.connect({ name: SIDEBAR_PORT });
const send = (message: FromSidebar) => port.postMessage(message);
const chat = new ChatList($('chat'));
const input = $<HTMLFormElement>('form').elements.namedItem('text') as HTMLInputElement;
let open = false;
let seen = 0;
let view: PartyView | undefined;

$('chat').ariaLabel = t('chat');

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
  $('status').textContent = view.status.text;
  $('continue').hidden = !view.status.canContinue;
  $('people').replaceChildren(
    ...view.people.map((person) => {
      const figure = h('i', { className: person.presence === 'ready' ? '' : 'low' });
      figure.style.setProperty('--c', person.color);
      figure.append(faceElement(person));
      return figure;
    }),
  );
  $('people').ariaLabel = view.people
    .map((person) => t('peopleState', person.name, t(presenceText[person.presence])))
    .join(', ');
  chat.update(messages, view.people);
}

function setOpen(next: boolean) {
  open = next;
  // Only the size request leaves this frame. It contains nothing private.
  window.parent.postMessage({ [SIDEBAR_TOGGLE]: open }, '*');
  render();
  if (open) input.focus();
  else $('open').focus();
}

$('open').addEventListener('click', () => setOpen(true));
$('close').addEventListener('click', () => setOpen(false));
$('continue').addEventListener('click', () => send({ type: 'continue' }));
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && open) setOpen(false);
});
connectChatForm($<HTMLFormElement>('form'), (text) => send({ type: 'chat', text }));
port.onMessage.addListener((message: ToSidebar) => {
  view = message.view;
  render();
});
port.onDisconnect.addListener(() => {
  document.body.hidden = true;
});
render();
