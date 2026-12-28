import { browser } from 'wxt/browser';
import { t, translatePage } from '../../src/i18n.ts';
import {
  type FromSidebar,
  type PartyView,
  SIDEBAR_PORT,
  SIDEBAR_TOGGLE,
  type ToSidebar,
} from '../../src/messages.ts';
import { $, h } from '../../src/ui/dom.ts';
import { avatarElement, ChatList, connectChatForm } from '../../src/ui/people.ts';

translatePage();
const port = browser.runtime.connect({ name: SIDEBAR_PORT });
const send = (message: FromSidebar) => port.postMessage(message);
const chat = new ChatList($('chat'));
const input = $<HTMLFormElement>('form').elements.namedItem('text') as HTMLInputElement;
let open = false;
let seen = 0;
let view: PartyView | undefined;

input.placeholder = t('chatPlaceholder');
input.ariaLabel = t('chatPlaceholder');
$('chat').ariaLabel = t('chat');
$('close').ariaLabel = t('closeChat');

function render() {
  const messages = view?.chat ?? [];
  $('open').hidden = open;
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
    ...view.people.map((person) =>
      h('span', { title: person.name, className: person.presence }, avatarElement(person)),
    ),
  );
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
