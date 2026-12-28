import { decodeInvite, type Profile, profileSchema } from '@openparty/protocol';
import { originsFor, parseWebUrl } from '../adapters/registry.ts';
import { type MessageKey, t } from '../i18n.ts';
import type { Launch } from '../launch.ts';
import { makeAvatar } from '../profile/avatar.ts';
import { COLORS, loadProfile, saveProfile } from '../profile/store.ts';
import { loadSettings, saveSettings } from '../settings.ts';
import { $, h } from '../ui/dom.ts';
import { Row } from '../ui/row.ts';
import { Controller, type ControllerEvents } from './controller.ts';
import { VideoTab } from './video-tab.ts';

const errorText: Record<string, MessageKey> = {
  'invalid-code': 'badCode',
  'code-already-used': 'usedCode',
  'room-full': 'problemFull',
};
export const errorMessage = (error: unknown): string =>
  t(errorText[error instanceof Error ? error.message : ''] ?? 'badCode');

const randomColor = (): string => {
  const [value = 0] = crypto.getRandomValues(new Uint8Array(1));
  return COLORS[value % COLORS.length] ?? '#a3b5cc';
};

/** The first screen: profile, permission and how to connect. */
export async function runSetup(
  launch: Launch,
  events: ControllerEvents,
  showNotice: (text: string) => void,
  onReady: (controller: Controller, reply?: string) => void,
): Promise<void> {
  const joining = launch.invite !== undefined;
  const url = parseWebUrl(launch.tabUrl);
  const saved = await loadProfile();
  let avatar = saved?.avatar;
  let color = saved && COLORS.includes(saved.color) ? saved.color : randomColor();
  const nickname = $<HTMLInputElement>('nickname');
  const go = $<HTMLButtonElement>('go');
  const goManual = $<HTMLButtonElement>('go-manual');

  const preview = new Row($('avatar'));
  const drawAvatar = () => {
    const person = {
      id: 'self',
      name: nickname.value.trim() || t('you'),
      color,
      ...(avatar ? { avatar } : {}),
      self: true,
      host: false,
      duplicateName: false,
      presence: 'ready' as const,
    };
    preview.update([{ person, state: '' }], 2);
    $('avatar-remove').hidden = !avatar;
  };

  // Someone may already be typing.
  nickname.value ||= saved?.nickname ?? '';
  nickname.addEventListener('input', drawAvatar);
  $('colors').replaceChildren(
    ...COLORS.map((value, index) => {
      const input = h('input', {
        type: 'radio',
        name: 'color',
        value,
        checked: value === color,
        ariaLabel: t('colorNumber', index + 1),
      });
      input.style.setProperty('--c', value);
      input.addEventListener('change', () => {
        color = value;
        drawAvatar();
      });
      return input;
    }),
  );
  $<HTMLInputElement>('avatar-file').addEventListener('change', async ({ target }) => {
    const file = (target as HTMLInputElement).files?.[0];
    if (!file) return;
    try {
      avatar = await makeAvatar(file);
      showNotice('');
    } catch {
      showNotice(t('pictureError'));
    }
    drawAvatar();
  });
  $('avatar-remove').addEventListener('click', () => {
    avatar = undefined;
    drawAvatar();
  });
  drawAvatar();

  $('join-fields').hidden = !joining;
  goManual.hidden = joining;
  $('manual-hint').hidden = joining;
  $('setup-title').textContent = t(joining ? 'joinTitle' : 'setupTitle');
  $('setup-text').textContent = t(
    joining ? (launch.invite ? 'joinReady' : 'joinText') : 'setupText',
  );
  go.textContent = t(joining ? 'join' : 'startRelay');
  $<HTMLTextAreaElement>('code').value = launch.invite ?? '';
  const siteText = url
    ? originsFor(url).map((origin) => new URL(origin.slice(0, -1)).hostname)
    : [];
  $('setup-site').textContent = joining ? '' : t('siteOnly', siteText.join(', '));
  const details = document.querySelector<HTMLDetailsElement>('.privacy');
  if (details) details.open = !(await loadSettings()).noticeSeen;

  const begin = async (manual: boolean) => {
    // The permission request must come first, while the click still counts.
    if (!joining) {
      if (!url || launch.tabId === undefined) return;
      if (!(await VideoTab.requestAccess(url))) {
        showNotice(t('accessDenied', url.hostname));
        return;
      }
    }
    const profile: Profile | undefined = profileSchema.safeParse({
      nickname: nickname.value,
      color,
      ...(avatar ? { avatar } : {}),
    }).data;
    if (!profile) {
      nickname.focus();
      return;
    }
    go.disabled = true;
    goManual.disabled = true;
    try {
      await saveProfile(profile);
      await saveSettings({ noticeSeen: true });
      if (joining) {
        const code = $<HTMLTextAreaElement>('code').value;
        const invite = await decodeInvite(code);
        if (invite?.kind === 'relay') {
          onReady(await Controller.joinWithRelays(invite, profile, events));
        } else if (invite?.kind === 'answer') {
          showNotice(t('answerInstead'));
        } else {
          const { controller, reply } = await Controller.joinWithCode(code, profile, events);
          onReady(controller, reply);
        }
      } else {
        const controller = manual
          ? await Controller.hostWithCodes(profile, events)
          : await Controller.hostWithRelays(profile, events);
        onReady(controller);
        if (launch.tabId !== undefined) await controller.tab.attach(launch.tabId);
      }
    } catch (error) {
      console.error('[OpenParty]', error);
      showNotice(errorMessage(error));
    } finally {
      go.disabled = false;
      goManual.disabled = false;
    }
  };
  $('profile').addEventListener('submit', (event) => {
    event.preventDefault();
    void begin(false);
  });
  goManual.addEventListener('click', () => {
    if ($<HTMLFormElement>('profile').reportValidity()) void begin(true);
  });
  // Disabled in the page until now, so an early click cannot be lost.
  go.disabled = false;
  goManual.disabled = false;
  if (!nickname.value) nickname.focus();
}
