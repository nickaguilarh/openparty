import { browser } from 'wxt/browser';
import { PartyService } from '../../src/party/service.ts';
import { envelopeSchema, errand, newsSchema } from '../../src/requests.ts';

/**
 * The page that holds the party, which nobody sees. It outlives the pages of the video tab, so
 * the party goes on through a reload or the next episode.
 */
const service = new PartyService();
declare global {
  var openParty: PartyService | undefined;
}
// The chat over the video takes the cameras from here, where the browser allows it.
globalThis.openParty = service;

browser.runtime.onConnect.addListener((port) => service.accept(port));
browser.runtime.onMessage.addListener((raw: unknown, sender) => {
  const message = envelopeSchema.safeParse(raw).data;
  if (sender.id !== browser.runtime.id || message?.to !== 'offscreen') return;
  const news = newsSchema.safeParse(message.news).data;
  if (news) service.onNews(news);
});
// Tells everyone right away instead of letting the connection time out.
window.addEventListener('pagehide', () => service.quit());

void errand({ type: 'boot' }).then((boot) => boot && service.start(boot));
