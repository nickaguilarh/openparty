import { type CallStatus, MAX_CAMERAS } from '@openparty/protocol';
import { Emitter } from './emitter.ts';
import type { Party } from './host.ts';
import type { PeerId, Transport } from './transport.ts';

export type CallProblem = 'permission' | 'no-device' | 'too-many-cameras' | 'failed';

export class CallError extends Error {
  constructor(readonly problem: CallProblem) {
    super(problem);
  }
}

export interface CallEvents {
  change: undefined;
}

/** From best to worst. The last step stops our video but keeps the voice. */
export const QUALITY_STEPS = [
  { maxBitrate: 600_000, scale: 1, active: true },
  { maxBitrate: 300_000, scale: 1.5, active: true },
  { maxBitrate: 120_000, scale: 2, active: true },
  { maxBitrate: 60_000, scale: 4, active: false },
] as const;
const CHECK_INTERVAL_MS = 4000;
const GOOD_CHECKS_TO_IMPROVE = 4;

/** Picks the next quality step from packet loss. Drops quickly and recovers slowly. */
export function nextQuality(step: number, loss: number, goodChecks: number): number {
  if (loss > 0.08) return Math.min(step + 1, QUALITY_STEPS.length - 1);
  if (loss < 0.02 && goodChecks >= GOOD_CHECKS_TO_IMPROVE) return Math.max(step - 1, 0);
  return step;
}

const toCallError = (error: unknown): CallError => {
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return new CallError('permission');
  if (name === 'NotFoundError' || name === 'OverconstrainedError')
    return new CallError('no-device');
  return new CallError('failed');
};

const stop = (stream: MediaStream | undefined) => {
  for (const track of stream?.getTracks() ?? []) track.stop();
};

/** Voice and video. Media goes only to members who have joined the call. */
export class Call extends Emitter<CallEvents> {
  microphone: MediaStream | undefined;
  camera: MediaStream | undefined;
  /** Streams received from each member. */
  readonly remote = new Map<PeerId, { voice?: MediaStream; camera?: MediaStream }>();

  #inCall = false;
  #muted = false;
  #busy = false;
  #shared = new Map<PeerId, Set<MediaStream>>();
  #quality = new Map<PeerId, { step: number; good: number }>();
  #transport: Transport;
  #unsubscribe: (() => void)[] = [];
  #stopPartyEvents: () => void;
  #timer: ReturnType<typeof setInterval>;

  constructor(private readonly party: Party) {
    super();
    this.#transport = party.transport;
    this.#listen();
    this.#stopPartyEvents = party.on('change', () => this.#update());
    this.#timer = setInterval(() => void this.#adapt(), CHECK_INTERVAL_MS);
  }

  get status(): CallStatus {
    return {
      inCall: this.#inCall,
      mic: this.#inCall && !this.#muted && this.microphone !== undefined,
      camera: this.camera !== undefined,
    };
  }

  /** Our current video quality for a member, from 0 (best) to 3 (voice only). */
  qualityFor(peer: PeerId): number {
    return this.#quality.get(peer)?.step ?? 0;
  }

  async join(deviceId?: string): Promise<void> {
    if (this.#inCall) return;
    await this.#exclusive(async () => {
      this.microphone = await this.#openMicrophone(deviceId);
      this.#muted = false;
      this.#inCall = true;
    });
    this.#announce();
  }

  leave(): void {
    if (!this.#inCall) return;
    this.#inCall = false;
    this.#unshareAll();
    stop(this.microphone);
    stop(this.camera);
    this.microphone = undefined;
    this.camera = undefined;
    this.#announce();
  }

  setMuted(muted: boolean): void {
    if (!this.#inCall || this.#muted === muted) return;
    this.#muted = muted;
    for (const track of this.microphone?.getAudioTracks() ?? []) track.enabled = !muted;
    this.#announce();
  }

  async setCamera(on: boolean, deviceId?: string): Promise<void> {
    if (!this.#inCall) return;
    if (!on) {
      const camera = this.camera;
      this.camera = undefined;
      if (camera) this.#unshare(camera);
      stop(camera);
      this.#announce();
      return;
    }
    if (this.camera) return;
    const cameras = this.party.members.filter((member) => member.call.camera).length;
    if (cameras >= MAX_CAMERAS) throw new CallError('too-many-cameras');
    await this.#exclusive(async () => {
      const camera = await this.#request({
        video: {
          width: { ideal: 640 },
          height: { ideal: 360 },
          frameRate: { ideal: 24, max: 30 },
          ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
        },
      });
      // The person may have left the call while the browser was asking for permission.
      if (!this.#inCall) {
        stop(camera);
        return;
      }
      this.camera = camera;
      const track = camera.getVideoTracks()[0];
      if (track) track.onended = () => void this.setCamera(false);
    });
    this.#announce();
  }

  async switchMicrophone(deviceId: string): Promise<void> {
    if (!this.#inCall) return;
    await this.#exclusive(async () => {
      const next = await this.#openMicrophone(deviceId);
      const old = this.microphone;
      if (old) this.#unshare(old);
      stop(old);
      for (const track of next.getAudioTracks()) track.enabled = !this.#muted;
      this.microphone = next;
    });
    this.#announce();
  }

  async switchCamera(deviceId: string): Promise<void> {
    if (!this.camera) return;
    await this.setCamera(false);
    await this.setCamera(true, deviceId);
  }

  close(): void {
    this.leave();
    clearInterval(this.#timer);
    this.#stopPartyEvents();
    for (const off of this.#unsubscribe) off();
    this.clearHandlers();
    this.remote.clear();
  }

  #openMicrophone(deviceId?: string): Promise<MediaStream> {
    return this.#request({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
      },
    });
  }

  async #request(constraints: MediaStreamConstraints): Promise<MediaStream> {
    try {
      return await navigator.mediaDevices.getUserMedia(constraints);
    } catch (error) {
      throw toCallError(error);
    }
  }

  async #exclusive(task: () => Promise<void>): Promise<void> {
    if (this.#busy) return;
    this.#busy = true;
    try {
      await task();
    } finally {
      this.#busy = false;
    }
  }

  #listen(): void {
    const transport = this.#transport;
    this.#unsubscribe = [
      transport.on('stream', ({ from, stream }) => this.#onStream(from, stream)),
      transport.on('leave', (peer) => this.#forget(peer)),
    ];
  }

  #onStream(from: PeerId, stream: MediaStream): void {
    if (!this.#inCall) return;
    const kind = stream.getVideoTracks().length > 0 ? 'camera' : 'voice';
    this.remote.set(from, { ...this.remote.get(from), [kind]: stream });
    this.emit('change', undefined);
  }

  #forget(peer: PeerId): void {
    this.#shared.delete(peer);
    this.#quality.delete(peer);
    if (this.remote.delete(peer)) this.emit('change', undefined);
  }

  #announce(): void {
    this.party.setCall(this.status);
    this.#update();
    this.emit('change', undefined);
  }

  /** Shares our streams with exactly the people who are in the call. */
  #update(): void {
    if (this.party.transport !== this.#transport) {
      for (const off of this.#unsubscribe) off();
      this.#transport = this.party.transport;
      this.#shared.clear();
      this.#quality.clear();
      this.remote.clear();
      this.#listen();
    }
    if (!this.#inCall) this.remote.clear();
    const streams = [this.microphone, this.camera].filter((stream) => stream !== undefined);
    for (const member of this.party.members) {
      if (member.id === this.party.selfId) continue;
      const shared = this.#shared.get(member.id) ?? new Set();
      const wanted = this.#inCall && member.connected && member.call.inCall ? streams : [];
      for (const stream of shared) {
        if (wanted.includes(stream)) continue;
        this.#transport.unshare(stream, member.id);
        shared.delete(stream);
      }
      for (const stream of wanted) {
        if (shared.has(stream)) continue;
        this.#transport.share(stream, member.id);
        shared.add(stream);
      }
      this.#shared.set(member.id, shared);
      const received = this.remote.get(member.id);
      if (received && !member.call.inCall) this.remote.delete(member.id);
      else if (received?.camera && !member.call.camera) delete received.camera;
    }
  }

  #unshare(stream: MediaStream): void {
    for (const [peer, shared] of this.#shared) {
      if (shared.delete(stream)) this.#transport.unshare(stream, peer);
    }
  }

  #unshareAll(): void {
    for (const stream of [this.microphone, this.camera]) if (stream) this.#unshare(stream);
  }

  async #adapt(): Promise<void> {
    const track = this.camera?.getVideoTracks()[0];
    if (!track) return;
    for (const peer of this.#shared.keys()) {
      const connection = this.#transport.connection(peer);
      const sender = connection?.getSenders().find((candidate) => candidate.track === track);
      if (!connection || !sender) continue;
      try {
        await this.#adaptPeer(peer, connection, sender);
      } catch {
        // The connection closed during the check.
      }
    }
  }

  async #adaptPeer(peer: PeerId, connection: RTCPeerConnection, sender: RTCRtpSender) {
    let loss = 0;
    for (const report of (await connection.getStats()).values()) {
      if (report.type === 'remote-inbound-rtp') loss = Math.max(loss, report.fractionLost ?? 0);
    }
    const quality = this.#quality.get(peer) ?? { step: 0, good: 0 };
    quality.good = loss < 0.02 ? quality.good + 1 : 0;
    const step = nextQuality(quality.step, loss, quality.good);
    if (step !== quality.step) quality.good = 0;
    quality.step = step;
    this.#quality.set(peer, quality);

    const settings = QUALITY_STEPS[step] ?? QUALITY_STEPS[0];
    const parameters = sender.getParameters();
    const encoding = parameters.encodings[0];
    if (!encoding || encoding.maxBitrate === settings.maxBitrate) return;
    encoding.maxBitrate = settings.maxBitrate;
    encoding.scaleResolutionDownBy = settings.scale;
    encoding.active = settings.active;
    await sender.setParameters(parameters);
  }
}
