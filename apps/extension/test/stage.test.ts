import { expect, test } from 'vitest';
import { Stage } from '../src/party/stage.ts';

const nobody = new Set<string>();
const everyone = ['me', 'ana', 'ben', 'eva', 'leo', 'sol'];

test('shows every camera while they fit', () => {
  expect(new Stage().pick(['me', 'ana', 'ben'], nobody, 'me', 0)).toEqual(['ana', 'ben', 'me']);
});

test('shows four, leaving your own out first', () => {
  expect(new Stage().pick(everyone, nobody, 'me', 0)).toEqual(['ana', 'ben', 'eva', 'leo']);
});

test('gives the speaker the place of whoever has been quiet the longest', () => {
  const stage = new Stage();
  stage.pick(everyone, nobody, 'me', 0);
  stage.pick(everyone, new Set(['ben']), 'me', 1);
  stage.pick(everyone, new Set(['ana']), 'me', 2);
  stage.pick(everyone, new Set(['eva']), 'me', 3);
  // Leo never spoke, then Ben is the quietest.
  expect(stage.pick(everyone, new Set(['sol']), 'me', 4)).toEqual(['ana', 'ben', 'eva', 'sol']);
  expect(stage.pick(everyone, new Set(['leo']), 'me', 5)).toEqual(['ana', 'leo', 'eva', 'sol']);
});

test('keeps places while nobody new speaks', () => {
  const stage = new Stage();
  stage.pick(everyone, new Set(['sol']), 'me', 0);
  expect(stage.pick(everyone, nobody, 'me', 1)).toEqual(['sol', 'ana', 'ben', 'eva']);
});

test('your own voice does not move anyone', () => {
  const stage = new Stage();
  stage.pick(everyone, nobody, 'me', 0);
  expect(stage.pick(everyone, new Set(['me']), 'me', 1)).toEqual(['ana', 'ben', 'eva', 'leo']);
});

test('fills the place of a camera that goes off', () => {
  const stage = new Stage();
  stage.pick(everyone, nobody, 'me', 0);
  const without = everyone.filter((id) => id !== 'ben');
  expect(stage.pick(without, nobody, 'me', 1)).toEqual(['ana', 'eva', 'leo', 'sol']);
});

test('several people speaking at once all get in', () => {
  const stage = new Stage();
  stage.pick(everyone, nobody, 'me', 0);
  const shown = stage.pick(everyone, new Set(['sol', 'ana']), 'me', 1);
  expect(shown).toContain('sol');
  expect(shown).toContain('ana');
  expect(shown).toHaveLength(4);
});
