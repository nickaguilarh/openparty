import { describe, expect, it } from 'vitest';
import { decodeCommand, encodeCommand } from '../src/adapters/netflix/bridge.ts';
import { isSameVideo, originsFor, parseWebUrl, siteFor } from '../src/adapters/registry.ts';

const site = (url: string) => siteFor(new URL(url));

describe('sites', () => {
  it.each([
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=4s&si=track', 'youtube', 'dQw4w9WgXcQ'],
    ['https://youtu.be/dQw4w9WgXcQ?si=track', 'youtube', 'dQw4w9WgXcQ'],
    ['https://www.youtube.com/shorts/abcdefghijk', 'youtube', 'abcdefghijk'],
    ['https://www.netflix.com/watch/80100172?trackId=1', 'netflix', '80100172'],
    ['https://www.netflix.com/browse', 'netflix', undefined],
    [
      'https://www.disneyplus.com/en-gb/play/2f2fbcf5-0b1f-4d3f-8c0c-6a1a0e1fd111',
      'disney',
      '2f2fbcf5-0b1f-4d3f-8c0c-6a1a0e1fd111',
    ],
    ['https://www.primevideo.com/region/eu/detail/0ABCDEFGHIJ/ref=x', 'prime', '0ABCDEFGHIJ'],
    ['https://www.amazon.com/gp/video/detail/B0ABCDEFGH/', 'prime', 'B0ABCDEFGH'],
    ['https://www.crunchyroll.com/es/watch/GRDQPM1ZY/a-title', 'crunchyroll', 'GRDQPM1ZY'],
  ])('%s', (url, id, videoId) => {
    expect(site(url).id).toBe(id);
    expect(site(url).getVideoId(new URL(url))).toBe(videoId);
  });

  it('is not fooled by lookalike domains', () => {
    for (const url of [
      'https://notnetflix.com/watch/1',
      'https://netflix.com.evil.example/watch/1',
      'https://evil.example/netflix.com/watch/1',
      'https://www.amazon.com/cart/',
    ]) {
      expect(site(url).id).toBe('generic');
    }
  });

  it('recognises the same video and removes tracking from shared links', () => {
    expect(
      isSameVideo(
        'https://youtu.be/dQw4w9WgXcQ?si=a',
        'https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=b',
      ),
    ).toBe(true);
    expect(isSameVideo('https://www.netflix.com/watch/1', 'https://www.netflix.com/watch/2')).toBe(
      false,
    );
    const url = new URL('https://www.youtube.com/watch?v=dQw4w9WgXcQ&si=track');
    expect(siteFor(url).shareUrl(url)).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  });

  it('asks for the current site only', () => {
    expect(originsFor(new URL('https://www.netflix.com/watch/1'))).toEqual([
      'https://www.netflix.com/*',
    ]);
    expect(originsFor(new URL('http://localhost:4100/a'))).toEqual(['http://localhost/*']);
  });

  it('refuses addresses that are not web pages', () => {
    for (const url of ['javascript:alert(1)', 'file:///etc/passwd', 'chrome://settings', '', 'x'])
      expect(parseWebUrl(url)).toBeUndefined();
  });
});

describe('Netflix bridge', () => {
  it('accepts its three commands and nothing else', () => {
    expect(decodeCommand(encodeCommand({ action: 'seek', positionMs: 5 }))).toEqual({
      action: 'seek',
      positionMs: 5,
    });
    for (const bad of [{}, '{', '{"action":"eval"}', '{"action":"seek","positionMs":-1}']) {
      expect(decodeCommand(bad)).toBeUndefined();
    }
  });
});
