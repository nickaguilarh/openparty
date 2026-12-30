import { t, translatePage } from '../../src/i18n.ts';
import { request } from '../../src/requests.ts';
import { askForDevices } from '../../src/ui/devices.ts';
import { $ } from '../../src/ui/dom.ts';

/**
 * Asks for the microphone and camera on a page of its own. Some sites forbid every frame in
 * their pages to ask, ours included, and the popup closes when the question appears.
 */
translatePage();
$('ask').addEventListener('click', async () => {
  const allowed = await askForDevices(['microphone', 'camera']);
  $('result').textContent = t(allowed ? 'allowDone' : 'callPermission');
  if (!allowed) return;
  await request({ type: 'showTab' });
  window.close();
});
