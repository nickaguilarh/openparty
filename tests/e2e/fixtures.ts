import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type BrowserContext, test as base, chromium, expect, type Page } from '@playwright/test';
import { FILES } from './files.ts';
import { startRelay, startWebServer } from './servers.ts';

const extensionId = (): string => {
  const { key } = JSON.parse(readFileSync(`${FILES.extension}/manifest.json`, 'utf8'));
  const hash = createHash('sha256').update(Buffer.from(key, 'base64')).digest('hex').slice(0, 32);
  return [...hash].map((digit) => String.fromCharCode(97 + Number.parseInt(digit, 16))).join('');
};

/** One person with their own browser profile. */
export class Person {
  video!: Page;
  party!: Page;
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
    args: string[] = [],
  ): Promise<Person> {
    const folder = mkdtempSync(join(tmpdir(), 'openparty-'));
    const context = await chromium.launchPersistentContext(folder, {
      channel: 'chromium',
      locale: 'en-US',
      args: [
        `--disable-extensions-except=${FILES.extension}`,
        `--load-extension=${FILES.extension}`,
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
    await this.video.goto(url);
  }

  /** Does what the popup does: remembers the tab and opens the party window. */
  async openPartyWindow(invite?: string): Promise<void> {
    const url = invite === undefined ? this.video.url() : undefined;
    const opened = this.context.waitForEvent('page');
    await this.#control.evaluate(
      async ({ url, invite }) => {
        const [tab] = url ? await chrome.tabs.query({ url }) : [];
        const party = invite === undefined ? { tabId: tab?.id, tabUrl: url } : { invite };
        await chrome.storage.session.set({ party });
        await chrome.windows.create({ url: '/party.html', type: 'popup', width: 420, height: 800 });
      },
      { url: url?.replace(/:\d+/, ':*') && url, invite },
    );
    this.party = await opened;
    // The size of the real party window, without its title bar.
    await this.party.setViewportSize({ width: 400, height: 770 });
    this.party.on('console', (message) => {
      if (message.type() === 'error') console.log(`[${this.name}]`, message.text());
    });
    this.party.on('pageerror', (error) => console.log(`[${this.name}]`, error));
    this.party.on('dialog', (dialog) => void dialog.accept().catch(() => {}));
    await this.party.getByLabel('Nickname').fill(this.name);
  }

  async host(manual = false): Promise<void> {
    await this.openPartyWindow();
    await this.party
      .getByRole('button', { name: manual ? 'Start with manual codes' : 'Start party' })
      .click();
    await expect(this.party.locator('body')).toHaveAttribute('data-ready', 'true');
  }

  async invite(): Promise<string> {
    await this.party.evaluate(() => {
      navigator.clipboard.writeText = async (text) => {
        document.body.dataset.copied = text;
      };
    });
    await this.party.getByRole('button', { name: 'Copy invite' }).first().click();
    return (await this.party.locator('body').getAttribute('data-copied')) ?? '';
  }

  async join(invite: string): Promise<void> {
    await this.openPartyWindow(invite);
    await this.party.getByRole('button', { name: 'Join', exact: true }).click();
  }

  /** Accepts the shared video and waits for its tab. */
  async openSharedVideo(): Promise<void> {
    const opened = this.context.waitForEvent('page');
    await this.party.getByRole('button', { name: /Open video on/ }).click();
    this.video = await opened;
    await this.video.waitForLoadState();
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
  person: (name: string, args?: string[]) => Promise<Person>;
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
    await use(async (name, args) => {
      const settings = { relayUrls: [relay.url], stunUrl: '' };
      const person = await Person.create(name, settings, args);
      people.push(person);
      return person;
    });
    await Promise.all(people.map((person) => person.close()));
  },
});
export { expect };
