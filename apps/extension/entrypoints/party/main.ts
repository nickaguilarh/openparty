import { t, translatePage } from '../../src/i18n.ts';
import { clearLaunch, type Launch, loadLaunch, saveLaunch } from '../../src/launch.ts';
import {
  type Controller,
  type ControllerEvents,
  type EndReason,
  problemText,
} from '../../src/party/controller.ts';
import { Room } from '../../src/party/room.ts';
import { runSetup } from '../../src/party/setup.ts';
import { $ } from '../../src/ui/dom.ts';

let controller: Controller | undefined;
let room: Room | undefined;

const showNotice = (text: string) => {
  $('notice-text').textContent = text;
  $('notice').hidden = text === '';
};
const warnBeforeClosing = (event: BeforeUnloadEvent) => event.preventDefault();

function end(reason: EndReason) {
  const text = {
    removed: t('endedRemoved'),
    version: t('endedVersion'),
    full: t('problemFull'),
    left: t('endedLeft'),
  };
  window.removeEventListener('beforeunload', warnBeforeClosing);
  controller = undefined;
  room?.close();
  room = undefined;
  $('room').hidden = true;
  showNotice('');
  $('ended').hidden = false;
  $('ended-title').textContent = t('endedTitle');
  $('ended-text').textContent = text[reason];
  $('ended-title').focus();
}

const events: ControllerEvents = {
  onChange: () => room?.draw(),
  onReaction: (reaction) => room?.react(reaction),
  onProblem: (problem) => {
    // Someone else failing to connect is not a problem while our own party works.
    if (problem === 'relay-failed' && (controller?.party.members.length ?? 0) > 1) return;
    room?.fail(problem);
    showNotice(t(problemText[problem]));
  },
  onEnded: end,
};

/** Starts over in the same window. A guest gets the same invite, already filled in. */
async function retry(launch: Launch) {
  const failed = controller;
  controller = undefined;
  window.removeEventListener('beforeunload', warnBeforeClosing);
  // Someone who came in with an invite can be the host by now.
  const invite = launch.invite === undefined ? undefined : failed?.invite;
  await failed?.leave();
  await saveLaunch({ ...launch, ...(invite ? { invite } : {}) });
  location.reload();
}

async function main() {
  translatePage();
  $('ended-close').addEventListener('click', () => window.close());
  const launch = (await loadLaunch()) ?? { invite: '' };
  await runSetup(launch, events, showNotice, (ready, reply) => {
    controller = ready;
    showNotice('');
    window.addEventListener('beforeunload', warnBeforeClosing);
    room = new Room(ready, reply, showNotice, {
      onLeave: async () => {
        const leaving = controller;
        if (!leaving) return;
        end('left');
        await leaving.leave();
        await clearLaunch();
        window.close();
      },
      onRetry: () => void retry(launch),
    });
  });
}

// Tells everyone right away instead of letting the connection time out.
window.addEventListener('pagehide', () => void controller?.leave());
void main();
