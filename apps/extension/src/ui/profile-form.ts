import { type Profile, profileSchema } from '@openparty/protocol';
import { t } from '../i18n.ts';
import { makeAvatar } from '../profile/avatar.ts';
import { COLORS } from '../profile/store.ts';
import { $, h } from './dom.ts';
import { Row } from './row.ts';

/** Nickname, picture and color. Every change is sent as soon as it is made. */
export class ProfileForm {
  #avatar: string | undefined;
  #color = COLORS[0] ?? '';
  readonly #nickname = $<HTMLInputElement>('nickname');
  readonly #preview = new Row($('avatar'));

  constructor(private readonly onChange: (profile: Profile) => void) {
    $('colors').replaceChildren(
      ...COLORS.map((value, index) => {
        const input = h('input', {
          type: 'radio',
          name: 'color',
          value,
          ariaLabel: t('colorNumber', index + 1),
        });
        input.style.setProperty('--c', value);
        input.addEventListener('change', () => {
          this.#color = value;
          this.#save();
        });
        return input;
      }),
    );
    this.#nickname.addEventListener('input', () => this.#draw());
    this.#nickname.addEventListener('change', () => this.#save());
    $('profile').addEventListener('submit', (event) => event.preventDefault());
    $<HTMLInputElement>('avatar-file').addEventListener('change', async ({ target }) => {
      const file = (target as HTMLInputElement).files?.[0];
      if (!file) return;
      try {
        this.#avatar = await makeAvatar(file);
        $('profile-notice').textContent = '';
        this.#save();
      } catch {
        $('profile-notice').textContent = t('pictureError');
      }
    });
    $('avatar-remove').addEventListener('click', () => {
      this.#avatar = undefined;
      this.#save();
    });
  }

  show({ nickname, color, avatar }: Profile): void {
    // Someone may be typing.
    if (document.activeElement !== this.#nickname) this.#nickname.value = nickname;
    this.#color = color;
    this.#avatar = avatar;
    this.#draw();
  }

  #save(): void {
    this.#draw();
    const profile = profileSchema.safeParse({
      nickname: this.#nickname.value,
      color: this.#color,
      ...(this.#avatar ? { avatar: this.#avatar } : {}),
    }).data;
    if (profile) this.onChange(profile);
    else this.#nickname.reportValidity();
  }

  #draw(): void {
    const person = {
      id: 'self',
      name: this.#nickname.value.trim() || t('you'),
      color: this.#color,
      ...(this.#avatar ? { avatar: this.#avatar } : {}),
      self: true,
      host: false,
      presence: 'ready' as const,
    };
    this.#preview.update([{ person, state: '' }], 2);
    $('avatar-remove').hidden = !this.#avatar;
    for (const input of $('colors').querySelectorAll('input')) {
      input.checked = input.value === this.#color;
    }
  }
}
