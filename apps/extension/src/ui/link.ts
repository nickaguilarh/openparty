import { t } from '../i18n.ts';
import type { LinkView } from '../messages.ts';
import { h } from './dom.ts';

export const levelText = { good: 'signalGood', fair: 'signalFair', poor: 'signalPoor' } as const;

/** Three bars. Their number says it as well as their colour does. */
export const bars = (level: LinkView['level']): HTMLElement =>
  h(
    'span',
    { className: `bars ${level}`, attrs: { 'aria-hidden': 'true' } },
    h('b'),
    h('b'),
    h('b'),
  );

const NO_CAMERA =
  'M3 8a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v1l6-3v12l-6-3v1a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM4 3l16 18';

/** Stands where the bars would, for someone reached only through the relays. */
export function noCameraIcon(): SVGSVGElement {
  const svg = (name: string) => document.createElementNS('http://www.w3.org/2000/svg', name);
  const icon = svg('svg') as SVGSVGElement;
  icon.setAttribute('class', 'icon');
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('aria-hidden', 'true');
  const path = svg('path');
  path.setAttribute('d', NO_CAMERA);
  icon.append(path);
  return icon;
}

export const relayDetail = (): Node[] => [
  h('strong', {}, t('relayedTitle')),
  h('p', {}, t('relayedDetail')),
];

const videoText = (video: NonNullable<LinkView['video']>) => {
  if (video === 'off') return t('cameraOff');
  return video === 'voice' ? t('voiceOnly') : `${video}p`;
};

/** Everything measured, for whoever presses the bars. */
export function linkDetail({ level, ms, loss, video }: LinkView): Node[] {
  const row = (name: string, value: string) => [h('dt', {}, name), h('dd', {}, value)];
  return [
    h('strong', { className: level }, t(levelText[level])),
    h(
      'dl',
      {},
      ...row(t('latency'), `${ms} ms`),
      ...(video === undefined ? [] : row(t('video'), videoText(video))),
      ...row(t('loss'), `${loss} %`),
    ),
  ];
}
