import { GenericAdapter } from '../generic/index.ts';
import { isOn } from '../host.ts';
import type { Site } from '../types.ts';

const ID = /^[\w-]{6,20}$/;

class YouTubeAdapter extends GenericAdapter {
  override isAdPlaying(): boolean {
    return document.querySelector('.html5-video-player.ad-showing') !== null;
  }
}

const getVideoId = (url: URL): string | undefined => {
  const [, first, second] = url.pathname.split('/');
  const id = isOn(url, 'youtu.be')
    ? first
    : ['shorts', 'live', 'embed'].includes(first ?? '')
      ? second
      : url.searchParams.get('v');
  return id && ID.test(id) ? id : undefined;
};

export const youtube: Site = {
  id: 'youtube',
  name: 'YouTube',
  status: 'experimental',
  matches: (url) => isOn(url, 'youtube.com', 'youtu.be', 'youtube-nocookie.com'),
  getVideoId,
  shareUrl: (url) => {
    const id = getVideoId(url);
    return id ? `https://www.youtube.com/watch?v=${id}` : url.origin;
  },
  createAdapter: () => new YouTubeAdapter(),
};
