import { browser } from 'wxt/browser';
import type en from '../public/_locales/en/messages.json';

export type MessageKey = keyof typeof en;

export const t = (key: MessageKey, ...values: (string | number)[]): string =>
  browser.i18n.getMessage(key as never, values.map(String)) || key;

/** Fills in static page text marked with `data-i18n`. */
export function translatePage(): void {
  document.documentElement.lang = browser.i18n.getUILanguage();
  for (const element of document.querySelectorAll<HTMLElement>('[data-i18n]')) {
    element.textContent = t(element.dataset.i18n as MessageKey);
  }
  // Buttons that only have an icon.
  for (const element of document.querySelectorAll<HTMLElement>('[data-i18n-label]')) {
    const label = t(element.dataset.i18nLabel as MessageKey);
    element.ariaLabel = label;
    element.title = label;
  }
}
