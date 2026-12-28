/** True for `domain` itself and its subdomains, but not for lookalikes such as `notdomain`. */
export const isOn = (url: URL, ...domains: string[]): boolean =>
  domains.some((domain) => url.hostname === domain || url.hostname.endsWith(`.${domain}`));

export const isVisible = (element: Element | null): boolean => {
  if (!(element instanceof HTMLElement)) return false;
  const { width, height } = element.getBoundingClientRect();
  return width > 0 && height > 0 && getComputedStyle(element).visibility !== 'hidden';
};

export const isAnyVisible = (selector: string): boolean =>
  [...document.querySelectorAll(selector)].some(isVisible);
