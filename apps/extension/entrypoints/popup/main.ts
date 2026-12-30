import { browser } from 'wxt/browser';
import { parseWebUrl } from '../../src/adapters/registry.ts';
import { t, translatePage } from '../../src/i18n.ts';
import { loadProfile } from '../../src/profile/store.ts';
import { request } from '../../src/requests.ts';
import { loadSession } from '../../src/session.ts';
import { $ } from '../../src/ui/dom.ts';
import { connectParty } from '../../src/ui/popup-party.ts';
import { connectStart, loadDraft, mayHaveVideo, showNotice } from '../../src/ui/popup-start.ts';
import { endText } from '../../src/ui/status.ts';

async function main() {
  translatePage();
  const [active] = await browser.tabs.query({ active: true, currentWindow: true });
  const url = parseWebUrl(active?.url);
  const tab =
    url && active?.id !== undefined
      ? { id: active.id, url, hasVideo: await mayHaveVideo(active.id, url) }
      : undefined;

  const show = (inParty: boolean) => {
    $('party-view').hidden = !inParty;
    $('start-view').hidden = inParty;
  };
  const showStart = async (onJoined: () => void) => {
    const session = await loadSession();
    connectStart({
      tab,
      profile: await loadProfile(),
      draft: await loadDraft(),
      saved: session?.state === 'away' ? session : undefined,
      onJoined,
    });
    show(false);
  };
  const showParty = () => {
    show(true);
    showNotice('');
    connectParty(tab, (reason) => {
      if (reason === 'left') return window.close();
      if (!reason) return location.reload();
      showNotice(t(endText[reason]));
      // Another party needs a page that knows nothing about this one.
      void showStart(() => location.reload());
    });
  };
  // Also brings back a party that stopped by accident.
  const { ok } = await request({ type: 'check' });
  if (ok) showParty();
  else {
    await showStart(() => {
      showParty();
      // The button that had the focus is gone.
      $('status').focus();
    });
  }
}

void main();
