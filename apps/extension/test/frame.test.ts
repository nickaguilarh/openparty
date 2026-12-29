import { expect, test } from 'vitest';
import { arrange, cover, grid } from '../src/party/frame.ts';

const face = (name: string, camera = false, self = false) => ({ name, camera, self });
const names = (faces: { name: string }[]) => faces.map(({ name }) => name);

test('without cameras everyone sits in the row', () => {
  const { tiles, row } = arrange([face('you', false, true), face('Ana')]);
  expect(tiles).toEqual([]);
  expect(names(row)).toEqual(['you', 'Ana']);
});

test('friends with a camera get the large tiles, and you the small one', () => {
  const faces = [face('you', true, true), face('Ana', true), face('Leo')];
  const { tiles, inset, labels, row } = arrange(faces);
  expect(names(tiles)).toEqual(['Ana']);
  expect(inset?.name).toBe('you');
  expect(names(labels)).toEqual(['Leo']);
  expect(row).toEqual([]);
});

test('your camera is large while it is the only one', () => {
  const { tiles, inset, labels } = arrange([face('you', true, true), face('Ana')]);
  expect(names(tiles)).toEqual(['you']);
  expect(inset).toBeUndefined();
  expect(names(labels)).toEqual(['Ana']);
});

test('tiles fill the picture, and a shorter last row is centered', () => {
  const area = { x: 0, y: 0, width: 960, height: 540 };
  expect(grid(0, area)).toEqual([]);
  expect(grid(1, area)).toEqual([area]);
  expect(grid(2, area).map(({ x, width }) => [x, width])).toEqual([
    [0, 476],
    [484, 476],
  ]);
  expect(grid(3, area)[2]).toEqual({ x: 242, y: 274, width: 476, height: 266 });
});

test('pictures are cropped to fill a tile, never stretched', () => {
  const box = { x: 0, y: 0, width: 400, height: 400 };
  expect(cover(640, 480, box)).toEqual({ x: 80, y: 0, width: 480, height: 480 });
  expect(cover(480, 640, box)).toEqual({ x: 0, y: 80, width: 480, height: 480 });
});
