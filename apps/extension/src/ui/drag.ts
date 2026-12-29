/** Movement below this is a click, not a drag. */
const SLOP = 5;
const STEP = 24;
const KEYS: Record<string, [number, number]> = {
  ArrowLeft: [-STEP, 0],
  ArrowRight: [STEP, 0],
  ArrowUp: [0, -STEP],
  ArrowDown: [0, STEP],
};

/**
 * Lets `data-drag` areas move the chat, with a pointer or with the arrow keys on the button
 * inside them. Distances are measured on the screen, because the frame moves under the pointer.
 */
export function connectDrag(move: (dx: number, dy: number, done: boolean) => void): void {
  for (const area of document.querySelectorAll<HTMLElement>('[data-drag]')) {
    let last: { x: number; y: number } | undefined;
    let dragged = false;
    area.addEventListener('pointerdown', (event) => {
      const button = (event.target as Element).closest('button');
      if (event.button !== 0 || (button && button !== area && button.id !== 'move')) return;
      last = { x: event.screenX, y: event.screenY };
      dragged = false;
      area.setPointerCapture(event.pointerId);
    });
    area.addEventListener('pointermove', (event) => {
      if (!last) return;
      const dx = event.screenX - last.x;
      const dy = event.screenY - last.y;
      if (!dragged && Math.hypot(dx, dy) < SLOP) return;
      dragged = true;
      last = { x: event.screenX, y: event.screenY };
      move(dx, dy, false);
    });
    const stop = () => {
      if (last && dragged) move(0, 0, true);
      last = undefined;
    };
    area.addEventListener('pointerup', stop);
    area.addEventListener('pointercancel', stop);
    // Dropping the bubble must not also open the chat.
    area.addEventListener(
      'click',
      (event) => {
        if (dragged && event.detail > 0) event.stopImmediatePropagation();
        dragged = false;
      },
      { capture: true },
    );
    area.addEventListener('keydown', (event) => {
      const step = KEYS[event.key];
      if (!step) return;
      event.preventDefault();
      move(...step, true);
    });
  }
}
