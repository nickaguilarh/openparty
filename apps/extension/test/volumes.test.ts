import { beforeEach, expect, it, vi } from 'vitest';

const stored: { volumes?: unknown } = {};
vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: {
        get: async () => ({ ...stored }),
        set: async (change: object) => void Object.assign(stored, change),
      },
    },
  },
}));
const { Volumes } = await import('../src/party/volumes.ts');

beforeEach(() => {
  delete stored.volumes;
});

it('remembers each friend in the next party', async () => {
  await new Volumes().set('Ben', 0.3);
  const next = new Volumes();
  expect(await next.get(' ben ')).toBe(0.3);
  expect(await next.get('Cat')).toBeUndefined();
});

it('keeps no name at full volume', async () => {
  const volumes = new Volumes();
  await volumes.set('Ben', 0.3);
  await volumes.set('Ben', 1);
  expect(stored.volumes).toEqual([]);
});

it('forgets whoever was changed longest ago', async () => {
  const volumes = new Volumes();
  for (let index = 0; index <= 50; index++) await volumes.set(`friend ${index}`, 0.5);
  const next = new Volumes();
  expect(await next.get('friend 0')).toBeUndefined();
  expect(await next.get('friend 50')).toBe(0.5);
});

it('ignores damaged data', async () => {
  stored.volumes = [['Ben', 7]];
  expect(await new Volumes().get('Ben')).toBeUndefined();
});
