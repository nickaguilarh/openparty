import { browser } from 'wxt/browser';
import { defineUnlistedScript } from 'wxt/utils/define-unlisted-script';
import { siteFor } from '../src/adapters/registry.ts';
import { type FromPlayer, PLAYER_PORT, type ToPlayer } from '../src/messages.ts';
import { SyncEngine } from '../src/sync/engine.ts';
import { OnPageChat } from '../src/ui/on-page-chat.ts';

const TICK_MS = 500;

/** Runs in every frame of the video tab while a party is on. */
export default defineUnlistedScript(() => {
  const scope = globalThis as { openPartyPlayer?: () => void };
  scope.openPartyPlayer?.();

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

  const stop = () => {
    clearInterval(timer);
    engine?.destroy();
    adapter.destroy();
    chat?.remove();
    port.disconnect();
    delete scope.openPartyPlayer;
  };
  scope.openPartyPlayer = stop;
  port.onDisconnect.addListener(stop);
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
    if (message.type === 'sidebar') chat?.setVisible(message.visible);
  });
  reportFrame();
});
