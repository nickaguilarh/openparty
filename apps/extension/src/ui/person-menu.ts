import { t } from '../i18n.ts';
import type { PersonView } from '../messages.ts';
import { $ } from './dom.ts';
import { linkFacts } from './link.ts';
import type { PartyClient } from './party-client.ts';
import { personName, presenceText } from './status.ts';

/** How one person is doing, and what can be done: volume, muting and removing. */
export class PersonMenu {
  readonly #dialog = $<HTMLDialogElement>('person');
  #selected: string | undefined;
  /** Removing cannot be undone, so it is asked in the same place. */
  #confirming = false;
  #factsKey = '';

  constructor(private readonly client: PartyClient) {
    const send = (volume: string, save: boolean) => {
      const person = this.#selected;
      if (person) client.send({ type: 'volume', person, volume: Number(volume), save });
    };
    const slider = $<HTMLInputElement>('volume');
    slider.addEventListener('input', () => {
      this.#sayVolume();
      send(slider.value, false);
    });
    // Saved when the slider is let go, not at every step.
    slider.addEventListener('change', () => send(slider.value, true));
    $('person-mute').addEventListener('click', () => {
      const person = this.#person;
      if (person?.sound) {
        client.send({ type: 'mute', person: person.id, muted: !person.sound.muted });
      }
    });
    $('person-remove').addEventListener('click', () => this.#ask(true));
    $('person-cancel').addEventListener('click', () => this.#ask(false));
    $('person-confirmed').addEventListener('click', () => {
      if (this.#selected) client.send({ type: 'remove', person: this.#selected });
      this.close();
    });
    $('person-close').addEventListener('click', () => this.close());
    this.#dialog.addEventListener('close', () => this.#leave());
  }

  get isOpen(): boolean {
    return this.#dialog.open;
  }

  get #person(): PersonView | undefined {
    return this.client.view?.people.find(({ id }) => id === this.#selected);
  }

  open(id: string): void {
    this.#selected = id;
    this.#confirming = false;
    this.draw();
    if (this.#person && !this.#dialog.open) this.#dialog.showModal();
  }

  close(): void {
    if (this.#dialog.open) this.#dialog.close();
  }

  /** The focus goes back to whom was pressed, or stays in the chat if they are gone. */
  #leave(): void {
    const index = this.client.view?.people.findIndex(({ id }) => id === this.#selected) ?? -1;
    this.#selected = undefined;
    const figures = document.querySelectorAll<HTMLElement>('#people .person > button.figure');
    (figures[index] ?? $('settings-open')).focus();
  }

  #ask(confirming: boolean): void {
    this.#confirming = confirming;
    this.draw();
    $(confirming ? 'person-cancel' : 'person-remove').focus();
  }

  #sayVolume(): void {
    const slider = $<HTMLInputElement>('volume');
    slider.ariaValueText = `${Math.round(Number(slider.value) * 100)} %`;
  }

  draw(): void {
    const person = this.#person;
    if (!person) {
      this.close();
      return;
    }
    const name = personName(person);
    const notes = [
      person.host && t('host'),
      t(presenceText[person.presence]),
      person.relayed && t('relayedDetail').replace(/\.$/, ''),
      person.duplicateName && t('sameName'),
    ];
    $('person-name').textContent = name;
    $('person-notes').textContent = `${notes.filter(Boolean).join('. ')}.`;
    const link = person.relayed ? undefined : person.link;
    $('person-facts').hidden = !link;
    const key = JSON.stringify(link ?? '');
    if (link && key !== this.#factsKey) $('person-facts').replaceChildren(...linkFacts(link));
    this.#factsKey = key;

    $('person-sound').hidden = !person.sound;
    $('volume-label').textContent = t('volumeOf', name);
    const slider = $<HTMLInputElement>('volume');
    // While it is held, the answers would pull it back.
    if (!slider.matches(':active')) slider.value = String(person.sound?.volume ?? 1);
    this.#sayVolume();
    $('person-mute').hidden = !person.sound;
    $('person-mute').textContent = t(person.sound?.muted ? 'unmute' : 'mute', name);

    const canRemove = !person.self && this.client.view?.isHost === true;
    $('person-remove').hidden = !canRemove;
    $('person-remove').textContent = t('removeName', name);
    $('person-question').textContent = t('removeConfirm', name);
    const confirming = this.#confirming && canRemove;
    $('person-options').hidden = confirming || !(person.sound || canRemove);
    $('person-confirm').hidden = !confirming;
  }
}
