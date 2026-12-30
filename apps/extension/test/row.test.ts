import { expect, test } from 'vitest';
import { cameraTiles } from '../src/ui/row.ts';

test('a single camera takes the whole width', () => {
  expect(cameraTiles(0)).toEqual([]);
  expect(cameraTiles(1)).toEqual(['wide']);
});

test('more cameras go two by two, and the odd one is centered', () => {
  expect(cameraTiles(2)).toEqual(['half', 'half']);
  expect(cameraTiles(3)).toEqual(['half', 'half', 'last']);
  expect(cameraTiles(4)).toEqual(['half', 'half', 'half', 'half']);
});
