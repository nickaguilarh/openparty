import { describe, expect, it, vi } from 'vitest';

const stored: { settings?: object } = {};
vi.mock('wxt/browser', () => ({
  browser: { storage: { local: { get: async () => ({ ...stored }) } } },
}));
const { loadSettings, toNetworkConfig } = await import('../src/settings.ts');

const DEFAULT = 'stun:stun.cloudflare.com:3478';

describe('STUN server', () => {
  it('is Cloudflare by default', async () => {
    delete stored.settings;
    expect(toNetworkConfig(await loadSettings()).iceServers).toEqual([{ urls: DEFAULT }]);
  });

  it('moves a saved former default, and keeps any other choice', async () => {
    stored.settings = { stunUrl: 'stun:stun.l.google.com:19302' };
    expect((await loadSettings()).stunUrl).toBe(DEFAULT);
    stored.settings = { stunUrl: 'stun:example.org:3478' };
    expect((await loadSettings()).stunUrl).toBe('stun:example.org:3478');
    stored.settings = { stunUrl: '' };
    expect((await loadSettings()).stunUrl).toBe('');
  });
});
