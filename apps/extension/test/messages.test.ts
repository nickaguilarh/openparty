import { expect, it } from 'vitest';
import { fromUiSchema } from '../src/messages.ts';
import { errandSchema, requestSchema } from '../src/requests.ts';

const accepts = (message: unknown) => fromUiSchema.safeParse(message).success;

it('accepts what each control sends, and nothing else', () => {
  expect(accepts({ type: 'mic' })).toBe(true);
  expect(accepts({ type: 'volume', person: 'p', volume: 0.5, save: true })).toBe(true);
  expect(accepts({ type: 'settings', change: { turn: null, lowerVolume: false } })).toBe(true);
  for (const message of [
    undefined,
    'mic',
    { type: 'steal' },
    { type: 'volume', person: 'p', volume: 3, save: true },
    { type: 'chat', text: 'x'.repeat(5000) },
    { type: 'reaction', emoji: '💣' },
    { type: 'control', mode: 'nobody' },
  ]) {
    expect(accepts(message)).toBe(false);
  }
});

it('lets the hidden page change only some of the session', () => {
  const change = { invite: 'x', tabId: 9, state: 'away' };
  const errand = errandSchema.parse({ type: 'session', id: 'a', change });
  expect(errand).toEqual({ type: 'session', id: 'a', change: { invite: 'x' } });
  const start = { type: 'start', tabId: 'one', mode: 'relay' };
  expect(requestSchema.safeParse(start).success).toBe(false);
});
