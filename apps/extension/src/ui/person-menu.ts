import { t } from '../i18n.ts';
import type { PersonView } from '../messages.ts';
import { $ } from './dom.ts';
import type { PartyClient } from './party-client.ts';
import { pressTwice } from './press-twice.ts';
import { personName, presenceText } from './status.ts';

/** What can be done with one person: volume, muting and removing. Opens by pressing them. */
export class PersonMenu {
  #selected: string | undefined;
  readonly #stopAsking: () => void;

  constructor(private readonly client: PartyClient) {
    const send = (volume: string, save: boolean) => {
      const person = this.#selected;
      if (person) client.send({ type: 'volume', person, volume: Number(volume), save });
    };
    const slider = $<HTMLInputElement>('volume');
    slider.addEventListener('input', () => send(slider.value, false));
    // Saved when the slider is let go, not at every step.
    slider.addEventListener('change', () => send(slider.value, true));
    $('person-mute').addEventListener('click', () => {
      const person = this.#person;
      if (person?.sound) {
        client.send({ type: 'mute', person: person.id, muted: !person.sound.muted });
      }
    });
    this.#stopAsking = pressTwice(
      $<HTMLButtonElement>('person-remove'),
      (asking) => {
        const name = this.#person ? personName(this.#person) : '';
        $('person-remove').textContent = t(asking ? 'removeConfirm' : 'removeName', name);
      },
      () => {
        if (this.#selected) client.send({ type: 'remove', person: this.#selected });
      },
    );
    $('person-close').addEventListener('click', () => this.#close());
    $('person').addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      // The chat would fold too.
      event.stopPropagation();
      this.#close();
    });
  }

  get #person(): PersonView | undefined {
    return this.client.view?.people.find(({ id }) => id === this.#selected);
  }

  toggle(id: string): void {
    this.#selected = this.#selected === id ? undefined : id;
    this.#stopAsking();
    this.draw();
    if (!this.#selected) return;
    $('person-close').focus();
    $('person').scrollIntoView({ block: 'nearest' });
  }

  #close(): void {
    const index = this.client.view?.people.findIndex(({ id }) => id === this.#selected) ?? -1;
    this.#selected = undefined;
    this.draw();
    document.querySelectorAll<HTMLElement>('#people .person > button.figure')[index]?.focus();
  }

  draw(): void {
    const person = this.#person;
    $('person').hidden = !person;
    if (!person) {
      this.#selected = undefined;
      return;
    }
    const name = personName(person);
    const notes = [
      person.host && t('host'),
      t(presenceText[person.presence]),
      person.relayed && t('relayedDetail'),
      person.duplicateName && t('sameName'),
    ];
    $('person-name').textContent = name;
    $('person-notes').textContent = `${notes.filter(Boolean).join('. ')}.`;
    $('person-sound').hidden = !person.sound;
    $('volume-label').textContent = t('volumeOf', name);
    const slider = $<HTMLInputElement>('volume');
    // While it is held, the answers would pull it back.
    if (!slider.matches(':active')) slider.value = String(person.sound?.volume ?? 1);
    $('person-mute').hidden = !person.sound;
    $('person-mute').textContent = t(person.sound?.muted ? 'unmute' : 'mute', name);
    $('person-remove').hidden = person.self || !this.client.view?.isHost;
  }
}
