const ASKING_MS = 4000;

/**
 * For what cannot be undone and sits close to other buttons. The first press only asks, and
 * `draw` says so. Returns how to stop asking.
 */
export function pressTwice(
  button: HTMLButtonElement,
  draw: (asking: boolean) => void,
  action: () => void,
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const ask = (asking: boolean) => {
    clearTimeout(timer);
    timer = asking ? setTimeout(() => ask(false), ASKING_MS) : undefined;
    draw(asking);
  };
  button.addEventListener('click', () => {
    if (timer === undefined) return ask(true);
    ask(false);
    action();
  });
  draw(false);
  return () => ask(false);
}
