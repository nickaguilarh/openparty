import { t, translatePage } from '../../src/i18n.ts';
import { clearLaunch, loadLaunch } from '../../src/launch.ts';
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
  $('notice').textContent = text;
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
  showNotice(text[reason]);
}

const events: ControllerEvents = {
  onChange: () => room?.draw(),
  onProblem: (problem) => {
    // Someone else failing to connect is not a problem while our own party works.
    if (problem === 'relay-failed' && (controller?.party.members.length ?? 0) > 1) return;
    showNotice(t(problemText[problem]));
  },
  onEnded: end,
};

async function main() {
  translatePage();
  const launch = (await loadLaunch()) ?? { invite: '' };
  await runSetup(launch, events, showNotice, (ready, reply) => {
    controller = ready;
    showNotice('');
    window.addEventListener('beforeunload', warnBeforeClosing);
    room = new Room(ready, reply, showNotice, async () => {
      const leaving = controller;
      if (!leaving) return;
      end('left');
      await leaving.leave();
      await clearLaunch();
      window.close();
    });
  });
}

// Tells everyone right away instead of letting the connection time out.
window.addEventListener('pagehide', () => void controller?.leave());
void main();
