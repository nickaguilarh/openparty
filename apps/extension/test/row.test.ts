import { expect, test } from 'vitest';
import { cameraTiles } from '../src/ui/row.ts';

const me = { id: 'me', self: true };
const [mara, leo, sol, iris] = ['mara', 'leo', 'sol', 'iris'].map((id) => ({ id, self: false }));
const layout = (...people: ({ id: string; self: boolean } | undefined)[]) =>
  Object.fromEntries(cameraTiles(people.filter((person) => person !== undefined)));

test('a single camera takes the whole width', () => {
  expect(layout(me)).toEqual({ me: 'wide' });
  expect(layout(mara)).toEqual({ mara: 'wide' });
});

test('our own face moves to a corner when one friend has a camera', () => {
  expect(layout(me, mara)).toEqual({ mara: 'wide', me: 'inset' });
  expect(layout(mara, leo)).toEqual({ mara: 'wide', leo: 'wide' });
});

test('three and four cameras share the space', () => {
  expect(layout(me, mara, leo)).toEqual({ mara: 'wide', leo: 'half', me: 'half' });
  expect(Object.values(layout(mara, leo, sol, iris))).toEqual(['half', 'half', 'half', 'half']);
});
