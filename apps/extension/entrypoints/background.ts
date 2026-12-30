import { browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
import { runErrand } from '../src/background/errands.ts';
import {
  accessGranted,
  answer,
  revive,
  tabClosed,
  tabLoaded,
  tabReplaced,
} from '../src/background/party.ts';
import { envelopeSchema, errandSchema, LOST, requestSchema } from '../src/requests.ts';

/**
 * Does what the offscreen document cannot: tabs, scripts, permissions and storage. The browser
 * stops it when idle and starts it again for each event, so the party is read from the session
 * every time.
 */
export default defineBackground(() => {
  browser.runtime.onMessage.addListener((raw: unknown, sender, reply) => {
    if (sender.id !== browser.runtime.id) return;
    if (raw === LOST) {
      if (sender.tab?.id !== undefined) void revive(sender.tab.id);
      return;
    }
    const message = envelopeSchema.safeParse(raw).data;
    // Scripts running in web pages may only report a lost party.
    const page = sender.url && URL.canParse(sender.url) ? new URL(sender.url) : undefined;
    if (message?.to !== 'background' || page?.protocol !== location.protocol) return;
    const request = requestSchema.safeParse(message.request).data;
    const errand = errandSchema.safeParse(message.errand).data;
    if (request) void answer(request).then(reply);
    else if (errand && page.pathname === '/offscreen.html') {
      void runErrand(errand).then(reply, () => reply(undefined));
    } else return;
    // The reply comes later.
    return true;
  });

  browser.tabs.onUpdated.addListener((tabId, { status }) => {
    if (status === 'complete') void tabLoaded(tabId);
  });
  browser.tabs.onRemoved.addListener((tabId) => void tabClosed(tabId));
  // Safari has no such event.
  browser.tabs.onReplaced?.addListener((added, removed) => void tabReplaced(added, removed));
  // The popup can close when the browser asks, before it hears the answer.
  browser.permissions.onAdded.addListener(() => void accessGranted());
});
