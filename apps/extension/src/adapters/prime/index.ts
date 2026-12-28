import { GenericAdapter } from '../generic/index.ts';
import { isAnyVisible, isOn } from '../host.ts';
import type { Site } from '../types.ts';

const AMAZON =
  /(?:^|\.)amazon\.(?:com|ca|de|es|fr|in|it|nl|co\.uk|co\.jp|com\.au|com\.br|com\.mx)$/;

/** Prime Video keeps a hidden trailer player on the page, so only its real player counts. */
class PrimeAdapter extends GenericAdapter {
  protected override candidates(): HTMLVideoElement[] {
    const player = [
      ...document.querySelectorAll<HTMLVideoElement>(
        '.dv-player-fullscreen video, .webPlayerSDKContainer video',
      ),
    ];
    return player.length > 0 ? player : super.candidates();
  }
  override isAdPlaying(): boolean {
    return isAnyVisible('.atvwebplayersdk-ad-timer, .atvwebplayersdk-ad-timer-countdown');
  }
}

const getVideoId = (url: URL) =>
  /\/(?:detail|dp)\/(?:[^/]+\/)?([A-Z0-9]{10,40})(?:\/|$)/i.exec(url.pathname)?.[1]?.toUpperCase();

export const prime: Site = {
  id: 'prime',
  name: 'Prime Video',
  status: 'experimental',
  matches: (url) =>
    isOn(url, 'primevideo.com') ||
    (AMAZON.test(url.hostname) && /\/(?:gp\/video|dp|detail)\//.test(url.pathname)),
  getVideoId,
  // Keeps the domain, because catalogues and accounts differ by country.
  shareUrl: (url) => `${url.origin}${url.pathname.replace(/\/ref=.*$/, '/')}`,
  createAdapter: () => new PrimeAdapter(),
};
