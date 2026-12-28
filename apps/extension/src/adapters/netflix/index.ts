import { GenericAdapter } from '../generic/index.ts';
import { isAnyVisible, isOn } from '../host.ts';
import type { Site } from '../types.ts';
import { COMMAND_EVENT, encodeCommand, type NetflixCommand } from './bridge.ts';

/**
 * Reads the standard video element, but sends commands to Netflix's own player.
 * Changing `currentTime` directly can stop playback with an error.
 */
class NetflixAdapter extends GenericAdapter {
  override async play(): Promise<void> {
    this.#command({ action: 'play' });
  }
  override pause(): void {
    this.#command({ action: 'pause' });
  }
  override seek(positionMs: number): void {
    this.#command({ action: 'seek', positionMs: Math.round(positionMs) });
  }
  override isAdPlaying(): boolean {
    return isAnyVisible('[data-uia^="ads-info"], [data-uia="modular-ads-container"]');
  }
  #command(command: NetflixCommand): void {
    document.dispatchEvent(new CustomEvent(COMMAND_EVENT, { detail: encodeCommand(command) }));
  }
}

const getVideoId = (url: URL) => /^(?:\/[a-z-]+)?\/watch\/(\d+)/.exec(url.pathname)?.[1];

export const netflix: Site = {
  id: 'netflix',
  name: 'Netflix',
  status: 'experimental',
  matches: (url) => isOn(url, 'netflix.com'),
  getVideoId,
  shareUrl: (url) => {
    const id = getVideoId(url);
    return id ? `https://www.netflix.com/watch/${id}` : 'https://www.netflix.com/browse';
  },
  createAdapter: () => new NetflixAdapter(),
};
