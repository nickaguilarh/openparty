import type { FromSidebar, Signal } from '../messages.ts';
import { h } from './dom.ts';

/**
 * The Picture in Picture button of the chat over the video. The browser only floats a video that
 * belongs to the frame that was clicked, so the party window sends this frame a copy. Where that
 * is not possible, the button brings the party window forward, which can float it itself.
 */
export function connectFloatingView(
  button: HTMLButtonElement,
  send: (message: FromSidebar) => void,
  onFloating: (floating: boolean) => void,
  /** Shows the cameras in the chat itself. `onCameras` says when they arrive or go. */
  cameras: HTMLVideoElement,
  onCameras: () => void,
) {
  const video = h('video', { muted: true, playsInline: true, autoplay: true });
  video.ariaHidden = 'true';
  video.style.cssText =
    'position:fixed;left:0;bottom:0;width:1px;height:1px;opacity:0;pointer-events:none';
  document.body.append(video);
  let connection: RTCPeerConnection | undefined;
  let open = false;
  const floating = () => document.pictureInPictureElement === video;

  const stop = () => {
    if (!connection) return;
    connection.close();
    connection = undefined;
    video.srcObject = null;
    cameras.srcObject = null;
    onCameras();
    send({ type: 'mirror', on: false });
  };

  button.addEventListener('click', async () => {
    try {
      if (floating()) await document.exitPictureInPicture();
      else await video.requestPictureInPicture();
    } catch {
      send({ type: 'show' });
    }
  });
  video.addEventListener('enterpictureinpicture', () => {
    button.ariaPressed = 'true';
    send({ type: 'floating', on: true });
    onFloating(true);
  });
  video.addEventListener('leavepictureinpicture', () => {
    button.ariaPressed = 'false';
    send({ type: 'floating', on: false });
    onFloating(false);
    if (!open) stop();
  });
  // The small window has a pause button, and a paused picture would be a frozen party.
  for (const each of [video, cameras]) {
    each.addEventListener('pause', () => {
      if (each.srcObject) void each.play().catch(() => {});
    });
  }

  return {
    /** The copy is made while the chat is open, so it is ready before the click. */
    setOpen(next: boolean): void {
      open = next;
      if (open && !connection) send({ type: 'mirror', on: true });
      if (!open && !floating()) stop();
    },
    async receive({ description, candidate }: Signal): Promise<void> {
      if (description?.type === 'offer') {
        connection?.close();
        const next = new RTCPeerConnection();
        connection = next;
        next.ontrack = ({ streams, transceiver }) => {
          // The party window sends the picture that floats first, then the cameras.
          const target = transceiver.mid === '0' ? video : cameras;
          target.srcObject = streams[0] ?? null;
          void target.play().catch(() => {});
          onCameras();
        };
        next.onicecandidate = (event) => {
          if (event.candidate)
            send({ type: 'signal', signal: { candidate: event.candidate.toJSON() } });
        };
        await next.setRemoteDescription(description);
        await next.setLocalDescription();
        const sdp = next.localDescription?.sdp;
        if (sdp) send({ type: 'signal', signal: { description: { type: 'answer', sdp } } });
      }
      if (candidate) await connection?.addIceCandidate(candidate as RTCIceCandidateInit);
    },
  };
}
