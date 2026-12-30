import { browser } from 'wxt/browser';
import { defineUnlistedScript } from 'wxt/utils/define-unlisted-script';
import { siteFor } from '../src/adapters/registry.ts';
import { type FromPlayer, PLAYER_PORT, type ToPlayer } from '../src/messages.ts';
import { LOST } from '../src/requests.ts';
import { SyncEngine } from '../src/sync/engine.ts';
import { OnPageChat } from '../src/ui/on-page-chat.ts';

const TICK_MS = 500;

/** Runs in every frame of the video tab while a party is on. */
export default defineUnlistedScript(() => {
  const scope = globalThis as { openPartyPlayer?: { working: boolean; stop: () => void } };
  // Browsers can say more than once that a page has loaded, and starting over would restart the
  // chat and the camera with it.
  if (scope.openPartyPlayer?.working) return;
  scope.openPartyPlayer?.stop();

  const port = browser.runtime.connect({ name: PLAYER_PORT });
  const send = (message: FromPlayer) => port.postMessage(message);
  const isTop = window === window.top;
  let engine: SyncEngine | undefined;
  let lastFrame = '';
  let ticks = 0;
  const chat = isTop ? new OnPageChat() : undefined;

  const site = siteFor(new URL(isTop ? location.href : document.referrer || location.href));
  const adapter = site.createAdapter();

  const start = () => {
    engine ??= new SyncEngine(adapter, {
      onLocalChange: (playback) => send({ type: 'local', playback }),
      onPresence: (presence) => send({ type: 'presence', presence }),
      onBlocked: (blocked) => send({ type: 'blocked', blocked }),
    });
  };

  const reportFrame = () => {
    const frame: FromPlayer = {
      type: 'frame',
      top: isTop,
      area: Math.round(adapter.visibleArea()),
      url: isTop ? location.href : '',
      title: isTop ? document.title.slice(0, 1000) : '',
    };
    const key = JSON.stringify(frame);
    if (key === lastFrame) return;
    lastFrame = key;
    send(frame);
  };

  const timer = setInterval(() => {
    reportFrame();
    engine?.tick();
    chat?.keepVisible();
    if (engine && ++ticks % 4 === 0) send({ type: 'drift', driftMs: Math.round(engine.driftMs) });
  }, TICK_MS);

  const release = () => {
    self.working = false;
    clearInterval(timer);
    engine?.destroy();
    engine = undefined;
    adapter.destroy();
    port.disconnect();
  };
  const stop = () => {
    release();
    chat?.remove();
    delete scope.openPartyPlayer;
  };
  const self = { working: true, stop };
  scope.openPartyPlayer = self;
  let ended = false;
  port.onDisconnect.addListener(() => {
    if (ended) return;
    stop();
    // The party may have stopped by accident. Fails when the extension itself is gone.
    if (isTop) void browser.runtime.sendMessage(LOST).catch(() => {});
  });
  port.onMessage.addListener((message: ToPlayer) => {
    if (message.type === 'control') {
      if (message.active) start();
      else {
        engine?.destroy();
        engine = undefined;
      }
    }
    if (message.type === 'target') engine?.setTarget(message.target, message.canControl);
    if (message.type === 'lead') engine?.lead();
    if (message.type === 'volume') adapter.setVolumeFactor(message.factor);
    if (message.type === 'end') {
      ended = true;
      if (message.keepChat) release();
      else stop();
    }
  });
  chat?.show();
  reportFrame();
});
