import { t } from '../i18n.ts';
import { copyButton } from './copy.ts';
import { $ } from './dom.ts';
import type { PartyClient } from './party-client.ts';

const errorText = {
  'invalid-code': 'badCode',
  'code-already-used': 'usedCode',
  'room-full': 'problemFull',
} as const;

/** The invite to copy, and the exchange of manual codes on both sides. */
export class Invite {
  /** The host opened the codes panel for one more friend. */
  #inviting = false;

  constructor(private readonly client: PartyClient) {
    const offer = $<HTMLTextAreaElement>('manual-offer');
    const answer = $<HTMLTextAreaElement>('manual-answer');
    const create = $<HTMLButtonElement>('manual-create');
    const accept = $<HTMLButtonElement>('manual-accept');
    copyButton($('invite-copy'), () => client.view?.invite);
    copyButton($('reply-copy'), () => client.view?.reply);
    copyButton($('manual-copy'), () => offer.value);
    const code = $<HTMLInputElement>('invite-text');
    code.addEventListener('focus', () => code.select());
    create.addEventListener('click', () => {
      create.disabled = true;
      client.send({ type: 'createCode' });
    });
    client.on('code', ({ code }) => {
      create.disabled = false;
      offer.value = code;
      answer.value = '';
      $('manual-steps').hidden = false;
      offer.select();
    });
    accept.addEventListener('click', () => {
      accept.disabled = true;
      client.send({ type: 'acceptReply', code: answer.value });
    });
    client.on('replied', ({ error }) => {
      accept.disabled = false;
      $('manual-notice').textContent = error ? t(errorText[error]) : '';
      if (error) return;
      $('manual-steps').hidden = true;
      this.#inviting = false;
      this.draw();
    });
  }

  /** A free seat or the button at the top was pressed. */
  press(): void {
    if (this.client.view?.mode === 'manual') {
      this.#inviting = !this.#inviting;
      this.draw();
      if (!$('invite-manual').hidden) $('manual-create').focus();
      return;
    }
    void navigator.clipboard.writeText(this.client.view?.invite ?? '').then(() => {
      $('announce').textContent = t('inviteCopied');
      const names = document.querySelectorAll('#people .empty .name, #invite span');
      for (const name of names) name.textContent = t('copied');
      setTimeout(() => {
        $('announce').textContent = '';
        for (const name of names) name.textContent = t('invite');
      }, 1500);
    });
  }

  draw(): void {
    const { view } = this.client;
    if (!view) return;
    const alone = view.people.length === 1;
    const { kind } = view.status;
    $('invite-manual').hidden =
      view.mode !== 'manual' || !view.isHost || !(alone || this.#inviting);
    // Someone who still has to choose a video can already invite.
    const waiting = kind === 'alone' || (kind === 'noTab' && alone);
    $('invite-copy').hidden = !waiting || view.mode === 'manual';
    // The chat already says it, in larger letters.
    $('manual-title').hidden = kind === 'alone';
    // There is nothing to read yet, so the code itself can be shown.
    $('invite-code').hidden = $('invite-copy').hidden || this.client.chat.length > 0;
    $<HTMLInputElement>('invite-text').value = view.invite ?? '';
    $('reply').hidden = kind !== 'reply';
    const reply = $<HTMLTextAreaElement>('reply-code');
    if (reply.value !== (view.reply ?? '')) reply.value = view.reply ?? '';
  }
}
