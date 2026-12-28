import { crunchyroll } from './crunchyroll/index.ts';
import { disney } from './disney/index.ts';
import { generic } from './generic/index.ts';
import { netflix } from './netflix/index.ts';
import { prime } from './prime/index.ts';
import type { Site } from './types.ts';
import { youtube } from './youtube/index.ts';

export const sites: readonly Site[] = [youtube, netflix, disney, prime, crunchyroll];

export const siteFor = (url: URL): Site => sites.find((site) => site.matches(url)) ?? generic;

export const parseWebUrl = (text: string | undefined): URL | undefined => {
  if (!text || !URL.canParse(text)) return undefined;
  const url = new URL(text);
  return url.protocol === 'https:' || url.protocol === 'http:' ? url : undefined;
};

export function isSameVideo(a: string | undefined, b: string | undefined): boolean {
  const [first, second] = [parseWebUrl(a), parseWebUrl(b)];
  if (!first || !second) return false;
  const site = siteFor(first);
  if (site !== siteFor(second)) return false;
  const id = site.getVideoId(first);
  return id !== undefined && id === site.getVideoId(second);
}

/** The permissions needed to control the player at this address. */
export const originsFor = (url: URL): string[] =>
  [url.origin, ...(siteFor(url).playerOrigins ?? [])].map((origin) => {
    // Match patterns do not allow ports.
    const { protocol, hostname } = new URL(origin);
    return `${protocol}//${hostname}/*`;
  });
