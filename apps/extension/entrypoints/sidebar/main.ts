import { MAX_PEERS, type Profile } from '@openparty/protocol';
import { browser } from 'wxt/browser';
import { t, translatePage } from '../../src/i18n.ts';
import {
  type PersonView,
  SIDEBAR_CLOSE,
  SIDEBAR_FLOATING,
  SIDEBAR_PORT,
  SIDEBAR_TOGGLE,
} from '../../src/messages.ts';
import { request } from '../../src/requests.ts';
import { askForDevices } from '../../src/ui/devices.ts';
import { $ } from '../../src/ui/dom.ts';
import { Floating } from '../../src/ui/floating.ts';
import { Invite } from '../../src/ui/invite.ts';
import { PartyClient } from '../../src/ui/party-client.ts';
import { ChatList, connectChatForm, readableColor } from '../../src/ui/people.ts';
import { PersonMenu } from '../../src/ui/person-menu.ts';
import { pressTwice } from '../../src/ui/press-twice.ts';
import { connectPushToTalk } from '../../src/ui/push-to-talk.ts';
import { reactionPicker } from '../../src/ui/reactions.ts';
import { Row } from '../../src/ui/row.ts';
import { SettingsDialog } from '../../src/ui/settings-dialog.ts';
import {
  callText,
  chatStatus,
  endText,
  lookOf,
  personName,
  personState,
  problemText,
  relayNote,
} from '../../src/ui/status.ts';

/** The party at the side of the video. The page around it cannot read what is here. */
translatePage();
/** Only size requests leave this frame. They contain nothing private. */
const tellPage = (message: object) => window.parent.postMessage(message, '*');
const client = new PartyClient(
  SIDEBAR_PORT,
  () => {
    document.body.hidden = true;
  },
  true,
);
const chat = new ChatList($('chat'));
const input = $<HTMLFormElement>('chat-form').elements.namedItem('text') as HTMLInputElement;
const mic = $<HTMLButtonElement>('mic');
const camera = $<HTMLButtonElement>('camera');
const person = new PersonMenu(client);
const invite = new Invite(client);
const settings = new SettingsDialog(client);
const floating = new Floating(client, $<HTMLButtonElement>('float'), (active) =>
  tellPage({ [SIDEBAR_FLOATING]: active }),
);
const row = new Row($('people'), {
  onSelect: (id) => person.open(id),
  onInvite: () => invite.press(),
});
let open = false;
let seen = 0;
/** Joining over another video looks like watching together, until we hear what the party watches. */
const SETTLED_MS = 3000;
/** Since when our video and the party's are the same one. */
let togetherAt: number | undefined;
/** The party went on to another video, as opposed to one we never opened. */
let moved = false;
/** The site that could not be opened from here. */
let refusedSite: string | undefined;

/** Changing only what is different keeps screen readers from repeating it. */
const write = (id: string, text: string) => {
  if ($(id).textContent !== text) $(id).textContent = text;
};

const ourselves = ({ nickname, color, avatar }: Profile): PersonView => ({
  id: 'self',
  name: nickname,
  color: readableColor(color),
  ...(avatar ? { avatar } : {}),
  self: true,
  host: false,
  duplicateName: false,
  presence: 'ready',
  call: { inCall: false, mic: false, camera: false },
  onCamera: false,
  speaking: false,
});

function drawBubble() {
  const messages = client.chat.length;
  const over = client.ended !== undefined;
  $('bubble').hidden = open;
  $('open').ariaExpanded = String(open);
  $('panel').hidden = !open || over;
  $('ended').hidden = !open || !over;
  if (open) seen = messages;
  const unread = Math.max(0, messages - seen);
  $('unread').hidden = unread === 0;
  $('unread').textContent = String(Math.min(unread, 99));
  $('open').ariaLabel = unread ? t('openChatUnread', unread) : t('openChat');
  const { call } = client.view ?? {};
  // Folded away, this is all that says the microphone or camera is on.
  $('live').hidden = over || !(call?.mic || call?.camera);
}

function draw() {
  drawBubble();
  const { view } = client;
  if (!view || client.ended) return;
  const { status, call, people, missing } = view;
  const look = lookOf(view);
  if (status.kind === 'missing') {
    moved ||= togetherAt !== undefined && Date.now() - togetherAt > SETTLED_MS;
    togetherAt = undefined;
  } else if (['playing', 'paused'].includes(status.kind) && client.self?.presence === 'ready') {
    togetherAt ??= Date.now();
    moved = false;
  }
  const { text, detail } = chatStatus(view, moved);
  const failed = status.kind === 'failed';
  write('status', text);
  write('status-detail', detail ?? '');
  $('panel').classList.toggle('lit', look === 'lit');
  $('panel').classList.toggle('plain', look === 'plain');
  $('continue').hidden = !view.canContinue;
  $('open-video').hidden = status.kind !== 'missing';
  const site = missing && new URL(missing.url).hostname;
  if (site) write('open-video', t('openVideo', site));
  const offer = status.kind === 'noTab' ? status.site : undefined;
  $('share').hidden = !offer;
  if (offer) write('share', t('shareVideo', offer));
  $('retry').hidden = !failed || view.mode === 'manual';
  $('failed-settings').hidden = !failed;

  let problem = '';
  if (call.problem) problem = t(callText[call.problem]);
  else if (view.problem) problem = t(problemText[view.problem]);
  else if (refusedSite && refusedSite === site) problem = t('accessFromPopup', site);
  write('notice-text', problem);
  $('notice').hidden = problem === '';
  $('allow').hidden = call.problem !== 'permission' || client.capturesHere;

  // Free seats in front of the lit screen: a row of four, then one at a time. Later, a button.
  const canInvite = view.ready && (view.mode === 'relay' || view.isHost);
  const free = Math.min(MAX_PEERS - people.length, Math.max(1, 4 - people.length));
  // Until the host lets us in, the party does not count even us.
  const { profile } = client;
  const seated = people.length > 0 || !profile ? people : [ourselves(profile)];
  row.update(
    seated.map((each) => ({
      person: { ...each, name: personName(each) },
      state: personState(each, call.inCall),
      camera: client.camera(each),
      speaking: each.speaking,
      waiting: !view.ready && !each.self,
      reaction: each.reaction,
    })),
    canInvite && look === 'lit' ? free : 0,
    t(view.mode === 'relay' ? 'copyInvite' : 'inviteTitle'),
  );
  $('invite').hidden = look !== 'now' || !canInvite || free < 1;
  $('people').hidden = look === 'plain';
  $('people').ariaLabel = t('people', people.length, MAX_PEERS);
  const note = relayNote(view);
  $('relay-note').hidden = note === undefined;
  if (note) write('relay-note-text', note);

  // Until there is somebody to talk to, what comes first is getting them in.
  const silent = client.chat.length === 0;
  const codes = status.kind === 'reply' || (status.kind === 'alone' && view.mode === 'manual');
  $('conversation').hidden = failed || (codes && silent);
  $('chat').hidden = look !== 'now' && silent;
  for (const each of $('conversation').querySelectorAll<HTMLInputElement | HTMLButtonElement>(
    'input, button',
  )) {
    each.disabled = !view.ready;
  }
  $('controls').hidden = (failed || codes) && !call.inCall;
  // Nothing worth floating yet.
  $('panel').classList.toggle('outside', !view.ready);
  $('debug').hidden = !view.troubled;
  mic.disabled = camera.disabled = !view.ready;
  mic.ariaPressed = String(call.mic);
  write('mic-text', t(call.inCall ? 'microphone' : 'joinCall'));
  $('camera-text').hidden = !call.inCall;
  $('controls').classList.toggle('in-call', call.inCall);
  camera.ariaPressed = String(call.camera);
  $('call-leave').hidden = !call.inCall;

  chat.update(client.chat, people);
  person.draw();
  invite.draw();
  settings.draw();
  floating.update(open);
  // Read by the automated tests and useful when reporting a problem.
  document.body.dataset.ready = String(view.ready);
  document.body.dataset.host = String(view.isHost);
}

/** Remembered, so the chat comes back as you left it, also after the page reloads it. */
const OPEN_KEY = 'chatOpen';

function setOpen(next: boolean) {
  open = next;
  tellPage({ [SIDEBAR_TOGGLE]: open });
  draw();
}

/** A press moves the focus with it. Opening on its own never takes it from the film. */
function press(next: boolean) {
  setOpen(next);
  void browser.storage.local.set({ [OPEN_KEY]: next });
  if (!next) return $('open').focus();
  input.focus();
  // It cannot take the focus while connecting.
  if (document.activeElement !== input) $('close').focus();
}

/** The browser asks for permission in this page, before the party's own page opens the device. */
async function toggleDevice(type: 'mic' | 'camera') {
  const { call } = client.view ?? {};
  if (!call) return;
  const kinds = [
    ...(call.inCall ? [] : ['microphone' as const]),
    ...(type === 'camera' && !call.camera ? ['camera' as const] : []),
  ];
  if (kinds.length > 0 && !client.capturesHere) await askForDevices(kinds);
  client.send({ type });
}

mic.addEventListener('click', () => void toggleDevice('mic'));
camera.addEventListener('click', () => void toggleDevice('camera'));
$('call-leave').addEventListener('click', () => client.send({ type: 'hangUp' }));
$('allow').addEventListener('click', () => void request({ type: 'askDevices' }));
/** Leaving takes two presses: this button is right over the film. */
const leave = $<HTMLButtonElement>('leave');
pressTwice(
  leave,
  (asking) => {
    const label = leave.querySelector('span');
    if (label) label.textContent = asking ? t('confirmLeave') : '';
    leave.classList.toggle('asking', asking);
    leave.ariaLabel = leave.title = t(asking ? 'confirmLeave' : 'leave');
  },
  () => client.send({ type: 'leave' }),
);
$('invite').addEventListener('click', () => invite.press());
$('open').addEventListener('click', () => press(true));
$('close').addEventListener('click', () => press(false));
$('continue').addEventListener('click', () => client.send({ type: 'continue' }));
$('share').addEventListener('click', () => client.send({ type: 'share' }));
$('retry').addEventListener('click', () => client.send({ type: 'retry' }));
$('open-video').addEventListener('click', async () => {
  const url = client.view?.missing?.url;
  const reply = await request({ type: 'openVideo' });
  if (reply.ok || !url) return;
  // This frame may not ask for a site. The popup can.
  refusedSite = new URL(url).hostname;
  draw();
});
for (const id of ['relay-fix', 'failed-settings']) {
  $(id).addEventListener('click', () => settings.open($(id), 'network'));
}
$('debug-copy').addEventListener('click', async () => {
  await navigator.clipboard.writeText($('debug-log').textContent ?? '');
  write('announce', t('copied'));
});
$('ended-close').addEventListener('click', () => tellPage({ [SIDEBAR_CLOSE]: true }));
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && open && !settings.isOpen && !person.isOpen) press(false);
});
$('chat').ariaLabel = t('chat');
$('invite').title = t('copyInvite');
$('debug-log').ariaLabel = t('debugTitle');
$('reaction-picker').append(reactionPicker((emoji) => client.send({ type: 'reaction', emoji })));
connectChatForm($<HTMLFormElement>('chat-form'), (text) => client.send({ type: 'chat', text }));
connectPushToTalk(client);

let announced: string | undefined;
client.on('view', ({ view }) => {
  draw();
  // The sticker is only a picture.
  const latest = view.people.filter((each) => each.reaction).at(-1);
  if (!latest?.reaction || latest.reaction.key === announced) return;
  announced = latest.reaction.key;
  write('announce', `${personName(latest)} ${latest.reaction.emoji}`);
});
client.on('chat', draw);
client.on('log', ({ text }) => {
  if ($('debug-log').textContent === text) return;
  $('debug-log').textContent = text;
  $('debug-log').scrollTop = $('debug-log').scrollHeight;
});
client.on('ended', ({ reason }) => {
  settings.close();
  person.close();
  floating.close();
  row.update([]);
  const { self } = client;
  if (self) {
    const seat = { ...self, name: personName(self), presence: 'ready' as const };
    new Row($('ended-people')).update([{ person: seat, state: '' }]);
  }
  write('ended-text', t(endText[reason]));
  setOpen(true);
  $('ended-title').focus();
});
draw();
void browser.storage.local.get(OPEN_KEY).then((stored) => setOpen(stored[OPEN_KEY] !== false));
