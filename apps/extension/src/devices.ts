import type { Devices } from './messages.ts';

/** The names are only given once the person has allowed a device. */
export async function listDevices(): Promise<Devices> {
  const all = await navigator.mediaDevices.enumerateDevices();
  const of = (kind: MediaDeviceKind) =>
    all
      .filter((device) => device.kind === kind && device.deviceId)
      .map(({ deviceId, label }) => ({ id: deviceId, label: label || kind }));
  return { microphones: of('audioinput'), cameras: of('videoinput') };
}
