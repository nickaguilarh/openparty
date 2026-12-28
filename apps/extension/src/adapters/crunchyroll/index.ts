import { GenericAdapter } from '../generic/index.ts';
import { isAnyVisible, isOn } from '../host.ts';
import type { Site } from '../types.ts';

class CrunchyrollAdapter extends GenericAdapter {
  override isAdPlaying(): boolean {
    return isAnyVisible('[data-testid="ad-badge"], [data-testid="vilos-ad_label"]');
  }
}

const getVideoId = (url: URL) =>
  /\/watch\/([A-Z0-9]{6,16})/i.exec(url.pathname)?.[1]?.toUpperCase();

export const crunchyroll: Site = {
  id: 'crunchyroll',
  name: 'Crunchyroll',
  status: 'experimental',
  matches: (url) => isOn(url, 'crunchyroll.com'),
  getVideoId,
  shareUrl: (url) => {
    const id = getVideoId(url);
    return id ? `https://www.crunchyroll.com/watch/${id}` : 'https://www.crunchyroll.com/';
  },
  playerOrigins: ['https://static.crunchyroll.com'],
  createAdapter: () => new CrunchyrollAdapter(),
};
