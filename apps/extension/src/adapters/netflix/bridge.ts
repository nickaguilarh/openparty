/** Messages between the extension and the small script that runs inside Netflix's page. */
export const COMMAND_EVENT = 'openparty:netflix-command';

export type NetflixCommand =
  { action: 'play' } | { action: 'pause' } | { action: 'seek'; positionMs: number };

export const encodeCommand = (command: NetflixCommand): string => JSON.stringify(command);

/** Checked by hand to keep the validation library out of Netflix's page. */
export function decodeCommand(detail: unknown): NetflixCommand | undefined {
  if (typeof detail !== 'string' || detail.length > 200) return undefined;
  let value: { action?: unknown; positionMs?: unknown } | null;
  try {
    value = JSON.parse(detail);
  } catch {
    return undefined;
  }
  if (value?.action === 'play' || value?.action === 'pause') return { action: value.action };
  const position = value?.positionMs;
  if (value?.action !== 'seek' || typeof position !== 'number') return undefined;
  return Number.isFinite(position) && position >= 0
    ? { action: 'seek', positionMs: position }
    : undefined;
}
