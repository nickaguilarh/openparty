import { REACTIONS, type Reaction } from '@openparty/protocol';
import { t } from '../i18n.ts';
import { h } from './dom.ts';

/** The six reactions, as buttons. */
export function reactionPicker(send: (emoji: Reaction) => void): HTMLElement {
  const picker = h('div', { className: 'reactions', attrs: { role: 'group' } });
  picker.ariaLabel = t('reactions');
  for (const emoji of REACTIONS) {
    const button = h('button', { type: 'button' }, emoji);
    button.ariaLabel = t('sendReaction', emoji);
    button.addEventListener('click', () => send(emoji));
    picker.append(button);
  }
  return picker;
}
