import { GenericAdapter } from '../generic/index.ts';
import { isAnyVisible, isOn } from '../host.ts';
import type { Site } from '../types.ts';

class DisneyAdapter extends GenericAdapter {
  override isAdPlaying(): boolean {
    return isAnyVisible('ad-badge-overlay, .overlay_interstitials__promo_skip_button');
  }
}

const getVideoId = (url: URL) =>
  /\/(?:play|video)\/([0-9a-f-]{20,})/i.exec(url.pathname)?.[1]?.toLowerCase();

export const disney: Site = {
  id: 'disney',
  name: 'Disney+',
  status: 'experimental',
  matches: (url) => isOn(url, 'disneyplus.com'),
  getVideoId,
  shareUrl: (url) => {
    const id = getVideoId(url);
    return id ? `https://www.disneyplus.com/play/${id}` : 'https://www.disneyplus.com/';
  },
  createAdapter: () => new DisneyAdapter(),
};
