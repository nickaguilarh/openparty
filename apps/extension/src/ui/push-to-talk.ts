import type { PartyClient } from './party-client.ts';

const isTyping = ({ target }: KeyboardEvent) =>
  target instanceof Element &&
  target.closest('input:not([type="checkbox"]), textarea, select') !== null;

/** Holding Space talks, while the chat has the focus and nobody is writing in it. */
export function connectPushToTalk(client: PartyClient): void {
  let talking = false;
  document.addEventListener('keydown', (event) => {
    const { inCall, pushToTalk } = client.view?.call ?? {};
    if (event.code !== 'Space' || !pushToTalk || !inCall || isTyping(event)) return;
    event.preventDefault();
    if (event.repeat) return;
    talking = true;
    client.send({ type: 'talk', on: true });
  });
  const stop = (event?: KeyboardEvent) => {
    if (!talking || (event && event.code !== 'Space')) return;
    event?.preventDefault();
    talking = false;
    client.send({ type: 'talk', on: false });
  };
  document.addEventListener('keyup', stop);
  window.addEventListener('blur', () => stop());
}
