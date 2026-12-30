import type { Signal } from '../messages.ts';

type Send = (signal: Signal) => void;

const passCandidates = (connection: RTCPeerConnection, send: Send) => {
  connection.onicecandidate = ({ candidate }) => {
    if (candidate) send({ candidate: candidate.toJSON() });
  };
};
const passDescription = async (connection: RTCPeerConnection, send: Send) => {
  await connection.setLocalDescription();
  const { type, sdp } = connection.localDescription ?? {};
  if (sdp && (type === 'offer' || type === 'answer')) send({ description: { type, sdp } });
};

/**
 * Carries a stream to another page of the extension, where the browser does not let them share
 * it. The connection stays inside this computer, so it needs no servers.
 */
export class HopSender {
  readonly #connection = new RTCPeerConnection();

  constructor(
    readonly stream: MediaStream,
    send: Send,
  ) {
    for (const track of stream.getTracks()) this.#connection.addTrack(track, stream);
    passCandidates(this.#connection, send);
    void passDescription(this.#connection, send).catch(() => {});
  }

  async receive({ description, candidate }: Signal): Promise<void> {
    try {
      if (description) await this.#connection.setRemoteDescription(description);
      if (candidate) await this.#connection.addIceCandidate(candidate as RTCIceCandidateInit);
    } catch {
      // Left over from a connection that was already closed.
    }
  }

  /** Leaves the tracks running: they belong to whoever made this. */
  close(): void {
    this.#connection.close();
  }
}

export class HopReceiver {
  readonly #connection = new RTCPeerConnection();
  readonly #send: Send;

  constructor(send: Send, onStream: (stream: MediaStream) => void) {
    this.#send = send;
    passCandidates(this.#connection, send);
    this.#connection.ontrack = ({ streams: [stream] }) => {
      if (stream) onStream(stream);
    };
  }

  async receive({ description, candidate }: Signal): Promise<void> {
    try {
      if (description) {
        await this.#connection.setRemoteDescription(description);
        await passDescription(this.#connection, this.#send);
      }
      if (candidate) await this.#connection.addIceCandidate(candidate as RTCIceCandidateInit);
    } catch {
      // Left over from a connection that was already closed.
    }
  }

  close(): void {
    this.#connection.close();
  }
}
