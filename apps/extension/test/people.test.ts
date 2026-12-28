import { expect, test } from 'vitest';
import { COLORS } from '../src/profile/store.ts';
import { readableColor, seatColors } from '../src/ui/people.ts';

test('only known colors are used, whatever other people send', () => {
  expect(readableColor('#E8CFA6')).toBe('#e8cfa6');
  for (const odd of ['#000000', '#14212f', undefined]) expect(COLORS).toContain(readableColor(odd));
  expect(readableColor('#000000')).toBe(readableColor('#000000'));
});

test('every seat has its own color', () => {
  const [first = '', second = ''] = COLORS;
  expect(seatColors([second, second, first])).toEqual([second, first, COLORS[2]]);
  expect(new Set(seatColors(Array(8).fill(first))).size).toBe(8);
});
