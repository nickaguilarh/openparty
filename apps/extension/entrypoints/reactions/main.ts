import { browser } from 'wxt/browser';
import { t } from '../../src/i18n.ts';
import { REACTIONS_PORT, RISE_MS, type ToReactions } from '../../src/messages.ts';
import { h } from '../../src/ui/dom.ts';

/**
 * Reactions floating up over the video. They arrive from the party's own page, never through the
 * video site, so the site cannot read who sent them. Nothing here makes a sound.
 */
const port = browser.runtime.connect({ name: REACTIONS_PORT });
let sent = 0;

port.onMessage.addListener(({ emoji, name, color }: ToReactions) => {
  const rise = h(
    'div',
    { className: 'rise' },
    h('span', { className: 'emoji' }, emoji),
    h('span', { className: 'who' }, name || t('you')),
  );
  rise.style.setProperty('--c', color);
  // Side by side, so several at once can all be seen.
  rise.style.setProperty('--lane', String(sent++ % 3));
  document.body.append(rise);
  setTimeout(() => rise.remove(), RISE_MS);
});
port.onDisconnect.addListener(() => document.body.replaceChildren());
// Safari closes a port that nothing refers to any more, even while it is being listened to.
window.addEventListener('pagehide', () => port.disconnect());
