import { fileURLToPath } from 'node:url';

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));

export const VIDEO_SECONDS = 1200;
const extension = process.env.TEST_EXTENSION ?? path(`.cache/extension-${process.pid}`);
export const FILES = {
  build: path('../../apps/extension/.output/chrome-mv3'),
  root: path('.cache'),
  /** Each run has its own copy, so several runs can happen at once. */
  extension,
  /** The same, but its browsers cannot connect directly. */
  blocked: `${extension}-blocked`,
  video: path('.cache/video.webm'),
};
