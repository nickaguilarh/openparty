import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type BrowserContext,
  test as base,
  chromium,
  expect,
  type Frame,
  type Page,
} from '@playwright/test';
import { FILES } from './files.ts';
import { startRelay, startWebServer } from './servers.ts';

const extensionId = (): string => {
  const { key } = JSON.parse(readFileSync(`${FILES.extension}/manifest.json`, 'utf8'));
  const hash = createHash('sha256').update(Buffer.from(key, 'base64')).digest('hex').slice(0, 32);
  return [...hash].map((digit) => String.fromCharCode(97 + Number.parseInt(digit, 16))).join('');
};

export interface Options {
  args?: string[];
  /** Two of these cannot connect directly. */
  blocked?: boolean;
}

/** One person with their own browser profile. */
export class Person {
  /** The tab with the video, or any other page before it is opened. */
  video!: Page;
  #control!: Page;

  private constructor(
    readonly name: string,
    readonly context: BrowserContext,
    private readonly folder: string,
    readonly id: string,
  ) {}

  static async create(
    name: string,
    settings: { relayUrls: string[]; stunUrl: string } | undefined,
    { args = [], blocked = false }: Options = {},
  ): Promise<Person> {
    const extension = blocked ? FILES.blocked : FILES.extension;
    const folder = mkdtempSync(join(tmpdir(), 'openparty-'));
    const context = await chromium.launchPersistentContext(folder, {
      channel: 'chromium',
      locale: 'en-US',
      args: [
        `--disable-extensions-except=${extension}`,
        `--load-extension=${extension}`,
        '--use-fake-device-for-media-stream',
        '--use-fake-ui-for-media-stream',
        '--autoplay-policy=no-user-gesture-required',
        // Both browsers are on this computer, where hidden local names do not always resolve.
        '--disable-features=WebRtcHideLocalIpsWithMdns',
        ...args,
      ],
    });
    const person = new Person(name, context, folder, extensionId());
    person.#control = await context.newPage();
    await person.#control.goto(`chrome-extension://${person.id}/popup.html`);
    if (settings) {
      await person.#control.evaluate(
        (settings) => chrome.storage.local.set({ settings }),
        settings,
      );
    }
    return person;
  }

  async openVideo(url: string): Promise<void> {
    this.video = await this.context.newPage();
    this.video.on('console', (message) => {
      const ours = message.location().url.startsWith('chrome-extension://');
      if (ours && message.type() === 'error') console.log(`[${this.name}]`, message.text());
    });
    await this.video.goto(url);
  }

  /** The chat over the video, which is where the party is seen. */
  get party(): Frame {
    const frame = this.frame('sidebar.html');
    if (!frame) throw new Error(`${this.name} has no party on ${this.video.url()}`);
    return frame;
  }

  frame(name: string): Frame | undefined {
    return this.video.frames().find((each) => each.url().includes(name) && !each.isDetached());
  }

  /** Waits for the chat, for example after its page was loaded again. */
  async waitForParty(): Promise<void> {
    await expect
      .poll(
        () =>
          this.frame('sidebar.html')
            ?.locator('body[data-ready]')
            .count()
            .catch(() => 0) ?? 0,
      )
      .toBe(1);
  }

  async host(manual = false): Promise<void> {
    const popup = await this.openPopup();
    await popup.getByLabel('Nickname').fill(this.name);
    const name = manual ? 'Start with manual codes' : 'Start a party here';
    await this.pressLast(popup, name);
    await this.waitForParty();
    await expect(this.party.locator('body')).toHaveAttribute('data-ready', 'true');
  }

  /** Presses what closes the popup, and goes back to the video. */
  async pressLast(popup: Page, name: string): Promise<void> {
    const closed = popup.waitForEvent('close');
    await popup.getByRole('button', { name }).click();
    await closed;
    await this.video.bringToFront();
  }

  async invite(): Promise<string> {
    await this.party.evaluate(() => {
      navigator.clipboard.writeText = async (text) => {
        document.body.dataset.copied = text;
      };
    });
    // Alone there is a large button for it, and later a small one beside the status.
    await this.party
      .getByRole('button', { name: /^(Copy invite|Invite)$/ })
      .first()
      .click();
    return (await this.party.locator('body').getAttribute('data-copied')) ?? '';
  }

  /** Pastes the invite in the popup, over any page. */
  async join(invite: string): Promise<void> {
    if (!this.video || this.video.isClosed()) await this.openLobby();
    const popup = await this.openPopup();
    await popup.getByLabel('Nickname').fill(this.name);
    await popup.getByLabel('Invite link or code').fill(invite);
    await popup.getByRole('button', { name: 'Join', exact: true }).click();
    await expect(popup.locator('#party-view')).toBeVisible();
    await popup.close();
    await this.video.bringToFront();
    await this.waitForParty();
  }

  /** A page without a video. */
  async openLobby(): Promise<void> {
    await this.context.route('http://localhost/lobby', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<title>Lobby</title><h1>Hello</h1>' }),
    );
    await this.openVideo('http://localhost/lobby');
  }

  /** Accepts the shared video, which takes the place of the page. */
  async openSharedVideo(): Promise<void> {
    const before = this.video.url();
    await this.party.getByRole('button', { name: /Open video on/ }).click();
    await this.video.waitForURL((url) => url.href !== before);
    await this.waitForParty();
  }

  /** Opens one section of the settings, at a person's pace: the frame has to grow first. */
  async openSettings(section: string): Promise<void> {
    const width = await this.video.evaluate(() => innerWidth);
    await this.party.getByRole('button', { name: 'Settings', exact: true }).click();
    await expect.poll(() => this.party.evaluate(() => innerWidth)).toBe(width);
    await this.video.waitForTimeout(300);
    await this.party.getByRole('button', { name: section, exact: true }).click();
  }

  /** Leaving takes two presses. */
  async leave(): Promise<void> {
    await this.party.locator('#leave').click();
    await this.party.locator('#leave').click();
    await expect.poll(() => this.frame('sidebar.html') === undefined).toBe(true);
  }

  /** Runs in one of our own pages, which can reach the browser and the party's hidden page. */
  inside<T, A>(task: (argument: A) => T | Promise<T>, argument: A): Promise<T> {
    return this.#control.evaluate(task as never, argument as never) as Promise<T>;
  }

  /** The volume and muting of each friend, where they are played. */
  voices(): Promise<[number, boolean][]> {
    return this.inside(() => {
      const page = chrome.extension
        .getViews()
        .find((view) => view.location.pathname === '/offscreen.html');
      const players = [...(page?.document.querySelectorAll('audio') ?? [])];
      return players.map(({ volume, muted }): [number, boolean] => [volume, muted]);
    }, undefined);
  }

  /** Stops the party's hidden page, as if it had failed. */
  async stopHiddenPage(): Promise<void> {
    await this.inside(() => chrome.offscreen.closeDocument(), undefined);
  }

  /** Opens the popup page. Headless browsers have no toolbar, so it is told which tab is active. */
  async openPopup(): Promise<Page> {
    const active = this.video.url();
    const popup = await this.context.newPage();
    await popup.addInitScript((active) => {
      const query = chrome.tabs.query.bind(chrome.tabs);
      chrome.tabs.query = (async () =>
        (await query({})).filter((tab) => tab.url === active)) as typeof chrome.tabs.query;
    }, active);
    await popup.goto(`chrome-extension://${this.id}/popup.html`);
    return popup;
  }

  tabUrls() {
    return this.#control.evaluate(async () =>
      (await chrome.tabs.query({})).map((tab) => tab.pendingUrl || tab.url),
    );
  }

  state() {
    return this.video.evaluate(() => {
      const video = document.querySelector('video');
      if (!video) throw new Error('No video');
      return { paused: video.paused, time: video.currentTime, at: Date.now() / 1000 };
    });
  }

  control(action: 'play' | 'pause' | number) {
    return this.video.evaluate((action) => {
      const video = document.querySelector('video');
      if (!video) return;
      if (action === 'play') void video.play();
      else if (action === 'pause') video.pause();
      else video.currentTime = action;
    }, action);
  }

  async close(): Promise<void> {
    await this.context.close().catch(() => {});
    rmSync(this.folder, { recursive: true, force: true });
  }
}

const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');

/** Checks one of our pages. The usual builder cannot enter the chat, which the site cannot see. */
export async function expectAccessible(page: Page | Frame): Promise<void> {
  await page.evaluate(axe);
  // Halfway through fading in, nothing has enough contrast.
  await page.evaluate(async () => {
    const ending = document
      .getAnimations()
      .filter(({ effect }) => Number.isFinite(effect?.getComputedTiming().endTime));
    await Promise.allSettled(ending.map(({ finished }) => finished));
  });
  const found = await page.evaluate(async () => {
    const { axe } = globalThis as unknown as {
      axe: {
        run(options: object): Promise<{ violations: { id: string; nodes: { html: string }[] }[] }>;
      };
    };
    // Inside a site, these are about the page around us.
    const ofPages = ['landmark-one-main', 'page-has-heading-one', 'region'];
    const enabled = window === window.top;
    const rules = Object.fromEntries(ofPages.map((id) => [id, { enabled }]));
    return (await axe.run({ rules })).violations.map(({ id, nodes }) => [
      id,
      nodes.map((n) => n.html),
    ]);
  });
  expect(found).toEqual([]);
}

/** Saves a picture to look at when SHOTS names a folder. */
export async function shot(page: Page, name: string): Promise<void> {
  if (!process.env.SHOTS) return;
  // The chat slides in.
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
}

/** Real distance between two videos, corrected for when each one was read. */
export async function driftMs(a: Person, b: Person): Promise<number> {
  const [first, second] = await Promise.all([a.state(), b.state()]);
  const elapsed = first.paused ? 0 : second.at - first.at;
  return Math.abs(second.time - first.time - elapsed) * 1000;
}

export async function expectInSync(a: Person, b: Person, paused: boolean, near?: number) {
  await expect(async () => {
    const [first, second] = await Promise.all([a.state(), b.state()]);
    expect(first.paused).toBe(paused);
    expect(second.paused).toBe(paused);
    if (near !== undefined) expect(Math.abs(first.time - near)).toBeLessThan(15);
    expect(await driftMs(a, b)).toBeLessThan(500);
  }).toPass({ timeout: 15_000 });
}

interface Fixtures {
  web: Awaited<ReturnType<typeof startWebServer>>;
  relay: Awaited<ReturnType<typeof startRelay>>;
  person: (name: string, options?: Options) => Promise<Person>;
}

export const test = base.extend<Fixtures>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright requires this form.
  web: async ({}, use) => {
    const web = await startWebServer();
    await use(web);
    web.close();
  },
  // biome-ignore lint/correctness/noEmptyPattern: Playwright requires this form.
  relay: async ({}, use) => {
    const relay = await startRelay();
    await use(relay);
    relay.close();
  },
  person: async ({ relay }, use) => {
    const people: Person[] = [];
    await use(async (name, options) => {
      const settings = { relayUrls: [relay.url], stunUrl: '' };
      const person = await Person.create(name, settings, options);
      people.push(person);
      return person;
    });
    await Promise.all(people.map((person) => person.close()));
  },
});
export { expect };
