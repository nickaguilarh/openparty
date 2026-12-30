import { t } from '../i18n.ts';

/** Copies when pressed, and says so on the button for a moment. */
export function copyButton(button: HTMLElement, text: () => string | undefined): void {
  const label = button.textContent;
  button.addEventListener('click', async () => {
    await navigator.clipboard.writeText(text() ?? '');
    button.textContent = t('copied');
    setTimeout(() => {
      button.textContent = label;
    }, 1500);
  });
}
