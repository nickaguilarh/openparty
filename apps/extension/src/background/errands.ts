import { browser } from 'wxt/browser';
import { parseWebUrl } from '../adapters/registry.ts';
import { Volumes } from '../party/volumes.ts';
import { loadProfile, saveProfile } from '../profile/store.ts';
import type { Boot, Errand } from '../requests.ts';
import { clearSession, loadSession, type Session, saveSession } from '../session.ts';
import { loadSettings, type Settings, saveSettings } from '../settings.ts';
import { attach, closeParty, inTurn } from './party.ts';
import { hasAccess, show } from './tabs.ts';

const volumes = new Volumes();

/** Runs only if the party of this message is still the current one. */
const during = (id: string, task: (session: Session) => Promise<void>) =>
  inTurn(async () => {
    const session = await loadSession();
    if (session?.id === id) await task(session);
  });

/** What the offscreen document needs from the browser. */
export async function runErrand(errand: Errand): Promise<unknown> {
  switch (errand.type) {
    case 'boot': {
      const session = await loadSession();
      if (!session) return undefined;
      const boot: Boot = {
        session,
        settings: await loadSettings(),
        profile: await loadProfile(),
      };
      return boot;
    }
    case 'attach': {
      const tabId = (await loadSession())?.tabId;
      if (tabId !== undefined) await attach(tabId);
      return;
    }
    case 'session':
      return during(errand.id, (session) => saveSession({ ...session, ...errand.change }));
    case 'ended':
      return during(errand.id, async ({ tabId: _, ...session }) => {
        if (errand.away && session.invite) await saveSession({ ...session, state: 'away' });
        else await clearSession();
        await closeParty();
      });
    case 'follow': {
      const url = parseWebUrl(errand.url);
      const tabId = (await loadSession())?.tabId;
      if (!url || tabId === undefined || !(await hasAccess(url))) return false;
      await show(url, tabId);
      return true;
    }
    case 'settings':
      return trySaving(errand.change);
    case 'profile':
      return saveProfile(errand.profile);
    case 'volume':
      return volumes.get(errand.name);
    case 'saveVolume':
      return volumes.set(errand.name, errand.volume);
    case 'live':
      await browser.action.setBadgeBackgroundColor({ color: '#ffd84a' });
      return browser.action.setBadgeText({ text: errand.on ? '●' : '' });
  }
}

async function trySaving(
  change: Extract<Errand, { type: 'settings' }>['change'],
): Promise<Settings | undefined> {
  const { turn, ...others } = change;
  try {
    return await saveSettings({
      ...others,
      ...(turn === undefined ? {} : { turn: turn ?? undefined }),
    });
  } catch {
    return undefined;
  }
}
