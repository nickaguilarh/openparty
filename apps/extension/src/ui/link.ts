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
