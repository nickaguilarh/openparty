import type { DeviceKind } from '../messages.ts';

const isGranted = (kind: DeviceKind): Promise<boolean> =>
  navigator.permissions
    .query({ name: kind as PermissionName })
    .then(({ state }) => state === 'granted')
    .catch(() => false);

export const areGranted = async (kinds: DeviceKind[]): Promise<boolean> =>
  (await Promise.all(kinds.map(isGranted))).every(Boolean);

/**
 * Makes the browser ask here, because the party's page is hidden and cannot. The devices are
 * closed at once: only the permission is wanted. A failure is not reported, since a header of the
 * site can block this frame and not the party's page, which tries next and says what happened.
 */
export async function askForDevices(kinds: DeviceKind[]): Promise<boolean> {
  if (await areGranted(kinds)) return true;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: kinds.includes('microphone'),
      video: kinds.includes('camera'),
    });
    for (const track of stream.getTracks()) track.stop();
    return true;
  } catch {
    return false;
  }
}
