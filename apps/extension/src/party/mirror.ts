import type { Signal } from '../messages.ts';

/** Where the picture comes from. Drawing stops while nobody watches. */
export interface Source {
  share(): MediaStream[];
  unshare(): void;
}

/**
 * Sends the picture of the party to the chat over the video, which cannot reach the cameras
 * itself. The connection stays inside this computer, so it needs no servers.
 */
export class Mirror {
  #connection: RTCPeerConnection | undefined;

  constructor(
    private readonly source: Source,
    private readonly send: (signal: Signal) => void,
  ) {}

  async start(): Promise<void> {
    this.stop();
    const connection = new RTCPeerConnection();
    this.#connection = connection;
    // The chat tells the pictures apart by their order.
    for (const stream of this.source.share()) {
      for (const track of stream.getTracks()) connection.addTrack(track, stream);
    }
    connection.onicecandidate = ({ candidate }) => {
      if (candidate) this.send({ candidate: candidate.toJSON() });
    };
    await connection.setLocalDescription();
    const sdp = connection.localDescription?.sdp;
    if (sdp && this.#connection === connection) {
      this.send({ description: { type: 'offer', sdp } });
    }
  }

  async receive({ description, candidate }: Signal): Promise<void> {
    try {
      if (description) await this.#connection?.setRemoteDescription(description);
      if (candidate) await this.#connection?.addIceCandidate(candidate as RTCIceCandidateInit);
    } catch {
      // Left over from a connection that was already replaced.
    }
  }

  stop(): void {
    if (!this.#connection) return;
    for (const { track } of this.#connection.getSenders()) track?.stop();
    this.#connection.close();
    this.#connection = undefined;
    this.source.unshare();
  }
}
