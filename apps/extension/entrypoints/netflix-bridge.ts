import { defineUnlistedScript } from 'wxt/utils/define-unlisted-script';
import { COMMAND_EVENT, decodeCommand } from '../src/adapters/netflix/bridge.ts';

interface NetflixPlayer {
  play(): void;
  pause(): void;
  seek(positionMs: number): void;
}
interface NetflixWindow {
  netflix?: {
    appContext?: {
      state?: {
        playerApp?: {
          getAPI?: () => {
            videoPlayer?: {
              getAllPlayerSessionIds(): string[];
              getVideoPlayerBySessionId(id: string): NetflixPlayer | undefined;
            };
          };
        };
      };
    };
  };
  openPartyBridge?: boolean;
}

/**
 * Runs inside Netflix's page, because its player object is not visible to extensions.
 * It can only play, pause and seek, which any script on the page could already do.
 */
export default defineUnlistedScript(() => {
  const page = window as unknown as NetflixWindow;
  if (page.openPartyBridge) return;
  page.openPartyBridge = true;

  const findPlayer = (): NetflixPlayer | undefined => {
    const players = page.netflix?.appContext?.state?.playerApp?.getAPI?.().videoPlayer;
    const sessions = players?.getAllPlayerSessionIds() ?? [];
    // Previews on the browse page have their own sessions.
    const session = sessions.find((id) => id.startsWith('watch')) ?? sessions[0];
    return session ? players?.getVideoPlayerBySessionId(session) : undefined;
  };

  document.addEventListener(COMMAND_EVENT, (event) => {
    const command = decodeCommand((event as CustomEvent<unknown>).detail);
    const player = command && findPlayer();
    if (!player) return;
    if (command.action === 'play') player.play();
    if (command.action === 'pause') player.pause();
    if (command.action === 'seek') player.seek(command.positionMs);
  });
});
