import { fileURLToPath } from 'node:url';

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));

export const VIDEO_SECONDS = 1200;
export const FILES = {
  build: path('../../apps/extension/.output/chrome-mv3'),
  root: path('.cache'),
  /** Each run has its own copy, so several runs can happen at once. */
  extension: process.env.TEST_EXTENSION ?? path(`.cache/extension-${process.pid}`),
  video: path('.cache/video.webm'),
};
