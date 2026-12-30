import { decodeInvite } from '@openparty/protocol';
import { browser } from 'wxt/browser';
import { parseWebUrl, siteFor } from '../../src/adapters/registry.ts';
import { t, translatePage } from '../../src/i18n.ts';
import { focusParty, type Launch, offerTab, openParty } from '../../src/launch.ts';
import { $ } from '../../src/ui/dom.ts';

async function main() {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  const url = parseWebUrl(tab?.url);
  if (await focusParty()) {
    if (url && tab?.id !== undefined) await offerTab({ tabId: tab.id, tabUrl: url.href });
    window.close();
    return;
  }
  translatePage();
  const start = $<HTMLButtonElement>('start');
  const join = $<HTMLButtonElement>('join');
  const launch = async (details: Launch) => {
    start.disabled = true;
    join.disabled = true;
    await openParty(details);
    window.close();
  };

  // An invite page has the code after `#`, which never reaches the page's server.
  const invite = url && (await decodeInvite(url.hash)) ? url.hash.slice(1) : undefined;
  if (invite) {
    $('site').textContent = t('popupInvite');
    start.hidden = true;
    join.textContent = t('popupJoinInvite');
    join.classList.add('main');
  } else if (url && tab?.id !== undefined) {
    const site = siteFor(url);
    const name = site.id === 'generic' ? url.hostname : site.name;
    const shown = site.status === 'experimental' ? t('siteExperimental', name) : name;
    $('site').textContent = t('popupSite', shown);
  } else {
    $('site').textContent = t('popupNoVideo');
    start.hidden = true;
    join.classList.add('main');
  }

  start.addEventListener('click', () => {
    if (!url || tab?.id === undefined) return;
    void launch({ tabId: tab.id, tabUrl: url.href, tabTitle: tab.title ?? '' });
  });
  join.addEventListener('click', () => void launch(invite ? { invite } : { invite: '' }));
  start.disabled = !url;
  join.disabled = false;
}

void main();
