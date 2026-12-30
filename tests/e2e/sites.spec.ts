import { readFileSync } from 'node:fs';
import type { BrowserContext } from '@playwright/test';
import { FILES } from './files.ts';
import { expect, expectInSync, type Person, shot, test } from './fixtures.ts';

/** Nothing in this file may reach the real sites. */
const OFFLINE = ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'];

const player = '<video src="/video.webm" style="width:900px;height:500px"></video>';

/** Pages we wrote to imitate how each site behaves. They contain nothing from the sites. */
const sites = [
  {
    name: 'YouTube',
    url: 'https://www.youtube.com/watch?v=abcdefghijk&si=tracking',
    shared: 'https://www.youtube.com/watch?v=abcdefghijk',
    html: `<div class="html5-video-player">${player}</div>`,
    ad: "document.querySelector('.html5-video-player').classList.toggle('ad-showing')",
  },
  {
    name: 'Netflix',
    url: 'https://www.netflix.com/watch/80100172?trackId=1',
    shared: 'https://www.netflix.com/watch/80100172',
    // Like the real player, it breaks when something else moves the video.
    html: `${player}<script>
      const video = document.querySelector('video');
      let allowed = false;
      const time = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime');
      const api = {
        play: () => video.play(),
        pause: () => video.pause(),
        seek: (ms) => { allowed = true; time.set.call(video, ms / 1000); },
      };
      video.addEventListener('seeking', () => {
        if (!allowed) document.title = 'BROKEN';
        allowed = false;
      });
      window.netflix = { appContext: { state: { playerApp: { getAPI: () => ({ videoPlayer: {
        getAllPlayerSessionIds: () => ['preview-1', 'watch-2'],
        getVideoPlayerBySessionId: (id) => (id === 'watch-2' ? api : undefined),
      } }) } } } };
    </script>`,
    ad: `(() => {
      const old = document.querySelector('[data-uia="ads-info-container"]');
      if (old) return old.remove();
      const ad = document.createElement('div');
      ad.dataset.uia = 'ads-info-container';
      ad.textContent = 'Ad';
      document.body.append(ad);
    })()`,
  },
  {
    name: 'Disney+',
    url: 'https://www.disneyplus.com/play/2f2fbcf5-0b1f-4d3f-8c0c-6a1a0e1fd111',
    shared: 'https://www.disneyplus.com/play/2f2fbcf5-0b1f-4d3f-8c0c-6a1a0e1fd111',
    // Like the real player: an ad badge that is always there and empty between ads, a time bar
    // whose clock differs from the video's, and a larger hidden video.
    html: `${player}
    <video src="/video.webm" muted style="visibility:hidden;width:1200px;height:700px"></video>
    <disney-web-player-ui>
      <ad-badge-overlay style="display:block;width:900px;height:100px"></ad-badge-overlay>
      <progress-bar></progress-bar>
    </disney-web-player-ui>
    <script>
      const film = document.querySelector('video');
      document.querySelector('ad-badge-overlay').attachShadow({ mode: 'open' });
      const root = document.querySelector('progress-bar').attachShadow({ mode: 'open' });
      root.innerHTML = '<div data-qa="progress-bar.seekableRange" role="slider"></div>';
      setInterval(() => {
        const bar = root.firstElementChild;
        if (!Number.isFinite(film.duration)) return;
        bar.setAttribute('aria-valuemax', Math.floor(film.duration) + 100);
        bar.setAttribute('aria-valuenow', Math.floor(film.currentTime) + 100);
      }, 200);
    </script>`,
    ad: `(() => {
      const root = document.querySelector('ad-badge-overlay').shadowRoot;
      if (root.firstElementChild) return root.firstElementChild.remove();
      root.innerHTML = '<div class="ad-badge-overlay--container">Ad 0:15</div>';
    })()`,
  },
  {
    name: 'Prime Video',
    url: 'https://www.primevideo.com/detail/0ABCDEFGHIJ/ref=atv_x',
    shared: 'https://www.primevideo.com/detail/0ABCDEFGHIJ/',
    // The page also has a larger trailer, which must be ignored.
    html: `<div class="webPlayerSDKContainer">${player}</div>
      <video src="/video.webm" muted style="width:1200px;height:700px"></video>`,
  },
] as const;

async function imitate(context: BrowserContext, origin: string, html: string) {
  await context.route(`${origin}/**`, async (route) => {
    if (!route.request().url().endsWith('/video.webm')) {
      await route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><title>Film</title>${html}`,
      });
      return;
    }
    const body = readFileSync(FILES.video);
    const start = Number(/bytes=(\d+)/.exec(route.request().headers().range ?? '')?.[1] ?? 0);
    await route.fulfill({
      status: 206,
      headers: {
        'content-type': 'video/webm',
        'accept-ranges': 'bytes',
        'content-range': `bytes ${start}-${body.length - 1}/${body.length}`,
      },
      body: body.subarray(start),
    });
  });
}

/** A tab opened by the extension starts loading before the imitation is ready, so load it again. */
async function openImitation(person: Person, url: string) {
  await person.openSharedVideo();
  expect(await person.tabUrls()).toContain(url);
  await person.video.goto(url);
}

for (const site of sites) {
  test(`imitated ${site.name}`, async ({ person }) => {
    const [ana, ben] = await Promise.all([
      person('Ana', { args: OFFLINE }),
      person('Ben', { args: OFFLINE }),
    ]);
    const { origin } = new URL(site.url);
    await Promise.all([ana, ben].map(({ context }) => imitate(context, origin, site.html)));
    // Lets the test reach a video inside a closed shadow root.
    for (const { context } of [ana, ben]) {
      await context.addInitScript(() => {
        const attach = Element.prototype.attachShadow;
        Element.prototype.attachShadow = function (options) {
          const root = attach.call(this, options);
          const query = document.querySelector.bind(document);
          document.querySelector = ((selector: string) =>
            query(selector) ?? root.querySelector(selector)) as typeof document.querySelector;
          return root;
        };
      });
    }
    await ana.openVideo(site.url);
    await ana.host();
    await ben.join(await ana.invite());
    await openImitation(ben, site.shared);

    // Clicks on the site's own buttons, which use the site's own player.
    const act = (who: typeof ana, action: string, value = 0) =>
      who.video.evaluate(
        ([action, value]) => {
          const page = window as unknown as {
            netflix?: {
              appContext: {
                state: {
                  playerApp: {
                    getAPI(): {
                      videoPlayer: {
                        getVideoPlayerBySessionId(
                          id: string,
                        ): Record<string, (value?: number) => void>;
                      };
                    };
                  };
                };
              };
            };
          };
          const api = page.netflix?.appContext.state.playerApp
            .getAPI()
            .videoPlayer.getVideoPlayerBySessionId('watch-2');
          const video = document.querySelector('video');
          if (api) api[action as string]?.(Number(value) * 1000);
          else if (action === 'seek' && video) video.currentTime = Number(value);
          else if (action === 'play') void video?.play();
          else video?.pause();
        },
        [action, value] as const,
      );
    await act(ana, 'play');
    await expectInSync(ana, ben, false);
    await act(ben, 'seek', 300);
    await expectInSync(ana, ben, false, 300);
    await act(ana, 'pause');
    await expectInSync(ana, ben, true, 300);
    await act(ben, 'play');
    await expectInSync(ana, ben, false, 300);

    if ('ad' in site) {
      await ben.video.evaluate(site.ad);
      await expect(ana.party.locator('#status')).toContainText('Waiting for Ben');
      await expect.poll(async () => (await ana.state()).paused).toBe(true);
      // The ad belongs to the site: we must not touch the player meanwhile.
      expect((await ben.state()).paused).toBe(false);
      await ben.video.evaluate(site.ad);
      await expectInSync(ana, ben, false, 300);
    }
    expect(await ana.video.title()).not.toBe('BROKEN');
    expect(await ben.video.title()).not.toBe('BROKEN');
  });
}

test('imitated Crunchyroll, whose player is in a frame from another address', async ({
  person,
}) => {
  const [ana, ben] = await Promise.all([
    person('Ana', { args: OFFLINE }),
    person('Ben', { args: OFFLINE }),
  ]);
  for (const { context } of [ana, ben]) {
    await imitate(
      context,
      'https://www.crunchyroll.com',
      '<iframe src="https://static.crunchyroll.com/player" style="width:950px;height:550px"></iframe>',
    );
    await imitate(context, 'https://static.crunchyroll.com', player);
  }
  await ana.openVideo('https://www.crunchyroll.com/es/watch/GRDQPM1ZY/a-title');
  await ana.host();
  await ben.join(await ana.invite());
  await openImitation(ben, 'https://www.crunchyroll.com/watch/GRDQPM1ZY');
  const film = (who: typeof ana) =>
    who.video.frameLocator('iframe[src*="static"]').locator('video');
  await film(ana).evaluate((video: HTMLVideoElement) => {
    video.currentTime = 90;
  });
  await expect
    .poll(() => film(ben).evaluate((video: HTMLVideoElement) => video.currentTime))
    .toBe(90);
});

test('moves guests to the next episode', async ({ person }) => {
  const [ana, ben] = await Promise.all([
    person('Ana', { args: OFFLINE }),
    person('Ben', { args: OFFLINE }),
  ]);
  for (const { context } of [ana, ben]) {
    await imitate(context, 'https://www.youtube.com', sites[0].html);
    await imitate(context, 'https://www.crunchyroll.com', player);
  }
  await ana.openVideo('https://www.youtube.com/watch?v=abcdefghijk');
  await ana.host();
  await ben.join(await ana.invite());
  await openImitation(ben, 'https://www.youtube.com/watch?v=abcdefghijk');
  await ana.control('play');
  await expectInSync(ana, ben, false);
  await ana.video.goto('https://www.youtube.com/watch?v=lmnopqrstuv');
  await expect.poll(() => ben.video.url()).toContain('lmnopqrstuv');
  await ana.control('play');
  await expectInSync(ana, ben, false);

  // Another site is never opened on its own. Only a while together tells it from having joined.
  await ben.video.waitForTimeout(3500);
  await ana.video.goto('https://www.crunchyroll.com/watch/GRDQPM1ZY');
  await expect(ben.party.locator('#status')).toHaveText('The party changed videos');
  await expect(ben.party.getByRole('button', { name: /^Open video on/ })).toBeVisible();
  await shot(ben.video, 'moved');
  expect(ben.video.url()).toContain('youtube.com');
});
