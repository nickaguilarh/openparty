import type { CallStatus } from '@openparty/protocol';
import { Emitter } from './emitter.ts';
import type { Party } from './host.ts';
import type { PeerId, Transport } from './transport.ts';

export type CallProblem = 'permission' | 'no-device' | 'failed';

export class CallError extends Error {
  constructor(readonly problem: CallProblem) {
    super(problem);
  }
}

export interface CallEvents {
  change: undefined;
}

/**
 * From best to worst, with each size relative to 360p. The first step is 720p, only for a small
 * call. The last step stops our video but keeps the voice.
 */
export const QUALITY_STEPS = [
  { maxBitrate: 1_500_000, scale: 0.5, active: true },
  { maxBitrate: 600_000, scale: 1, active: true },
  { maxBitrate: 300_000, scale: 1.5, active: true },
  { maxBitrate: 120_000, scale: 2, active: true },
  { maxBitrate: 60_000, scale: 4, active: false },
] as const;
/** More people than this and there is not enough upload for 720p. */
const HD_VIEWERS = 2;
const CHECK_INTERVAL_MS = 4000;
const GOOD_CHECKS_TO_IMPROVE = 4;

/** Picks the next quality step from packet loss. Drops quickly and recovers slowly. */
export function nextQuality(step: number, loss: number, goodChecks: number): number {
  if (loss > 0.08) return Math.min(step + 1, QUALITY_STEPS.length - 1);
  if (loss < 0.02 && goodChecks >= GOOD_CHECKS_TO_IMPROVE) return Math.max(step - 1, 0);
  return step;
}

/** A large call gets 360p, so capturing more would only cost processor time. */
const captureSize = (viewers: number) => {
  const height = viewers <= HD_VIEWERS ? 720 : 360;
  return {
    width: { ideal: (height * 16) / 9 },
    height: { ideal: height },
    frameRate: { ideal: 24, max: 30 },
  };
};

/** The best step allowed for this many people and a camera of this many lines. */
const bestStep = (viewers: number, lines: number): number =>
  viewers <= HD_VIEWERS && lines > 360 ? 0 : 1;

/** What to send one person, given their step, how many receive our video and its size. */
export function encodingFor(step: number, viewers: number, lines: number) {
  const best = Math.max(step, bestStep(viewers, lines));
  const { maxBitrate, scale, active } = QUALITY_STEPS[best] ?? QUALITY_STEPS[1];
  return { maxBitrate, active, scale: Math.max(1, scale * Math.max(1, lines / 360)) };
}

const toCallError = (error: unknown): CallError => {
  if (error instanceof CallError) return error;
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return new CallError('permission');
  if (name === 'NotFoundError' || name === 'OverconstrainedError')
    return new CallError('no-device');
  return new CallError('failed');
};

/** Where the microphone and camera come from. Some browsers need another page to open them. */
export interface CaptureSource {
  open(constraints: MediaStreamConstraints): Promise<MediaStream>;
  mute(stream: MediaStream, muted: boolean): void;
  close(stream: MediaStream): void;
}

export const ownCapture: CaptureSource = {
  open: (constraints) => navigator.mediaDevices.getUserMedia(constraints),
  mute: (stream, muted) => {
    for (const track of stream.getAudioTracks()) track.enabled = !muted;
  },
  close: (stream) => {
    for (const track of stream.getTracks()) track.stop();
  },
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
  /** Changes on leaving, so a device that opens after it is closed again. */
  #visit = 0;
  #captureHeight = 0;
  #shared = new Map<PeerId, Set<MediaStream>>();
  #quality = new Map<PeerId, { step: number; good: number }>();
  #transport: Transport;
  #unsubscribe: (() => void)[] = [];
  #stopPartyEvents: () => void;
  #timer: ReturnType<typeof setInterval>;

  constructor(
    private readonly party: Party,
    private readonly source: CaptureSource = ownCapture,
  ) {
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

  /** Our current video quality for a member, from 0 (best) to 4 (voice only). */
  qualityFor(peer: PeerId): number {
    return this.#quality.get(peer)?.step ?? 0;
  }

  async join(deviceId?: string): Promise<void> {
    if (this.#inCall) return;
    const visit = this.#visit;
    await this.#exclusive(async () => {
      const microphone = await this.#openMicrophone(deviceId);
      if (visit !== this.#visit) return this.#stop(microphone);
      this.microphone = microphone;
      this.#muted = false;
      this.#inCall = true;
    });
    if (this.#inCall) this.#announce();
  }

  leave(): void {
    this.#visit += 1;
    if (!this.#inCall) return;
    this.#inCall = false;
    this.#unshareAll();
    this.#stop(this.microphone);
    this.#stop(this.camera);
    this.microphone = undefined;
    this.camera = undefined;
    this.#announce();
  }

  setMuted(muted: boolean): void {
    if (!this.#inCall || this.#muted === muted) return;
    this.#muted = muted;
    if (this.microphone) this.source.mute(this.microphone, muted);
    this.#announce();
  }

  async setCamera(on: boolean, deviceId?: string): Promise<void> {
    if (!this.#inCall) return;
    if (!on) {
      const camera = this.camera;
      this.camera = undefined;
      if (camera) this.#unshare(camera);
      this.#stop(camera);
      this.#announce();
      return;
    }
    if (this.camera) return;
    const visit = this.#visit;
    await this.#exclusive(async () => {
      const size = captureSize(this.#others());
      this.#captureHeight = size.height.ideal;
      const camera = await this.#request({
        video: { ...size, ...(deviceId ? { deviceId: { exact: deviceId } } : {}) },
      });
      // The person may have left the call while the browser was asking for permission.
      if (visit !== this.#visit) {
        this.#stop(camera);
        return;
      }
      this.camera = camera;
      const track = camera.getVideoTracks()[0];
      if (track) track.onended = () => void this.setCamera(false);
    });
    this.#announce();
  }

  /** Without a device, the browser picks one. */
  async switchMicrophone(deviceId?: string): Promise<void> {
    if (!this.#inCall) return;
    const visit = this.#visit;
    await this.#exclusive(async () => {
      const next = await this.#openMicrophone(deviceId);
      if (visit !== this.#visit) return this.#stop(next);
      const old = this.microphone;
      if (old) this.#unshare(old);
      this.#stop(old);
      this.source.mute(next, this.#muted);
      this.microphone = next;
    });
    this.#announce();
  }

  async switchCamera(deviceId?: string): Promise<void> {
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

  /** How many others are in the call with us. */
  #others(): number {
    const { members, selfId } = this.party;
    return members.filter((each) => each.id !== selfId && each.connected && each.call.inCall)
      .length;
  }

  /** Changes what the camera captures when the call grows or shrinks. */
  async #resize(): Promise<void> {
    const track = this.camera?.getVideoTracks()[0];
    const size = captureSize(this.#others());
    if (!track || size.height.ideal === this.#captureHeight) return;
    this.#captureHeight = size.height.ideal;
    try {
      await track.applyConstraints(size);
    } catch {
      // The camera keeps its size, and what we send is still scaled to fit.
    }
    await this.#adapt(false);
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
      return await this.source.open(constraints);
    } catch (error) {
      throw toCallError(error);
    }
  }

  #stop(stream: MediaStream | undefined): void {
    if (stream) this.source.close(stream);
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
    // A new viewer must not get the full camera until the next check.
    void this.#adapt(false);
    void this.#resize();
  }

  #unshare(stream: MediaStream): void {
    for (const [peer, shared] of this.#shared) {
      if (shared.delete(stream)) this.#transport.unshare(stream, peer);
    }
  }

  #unshareAll(): void {
    for (const stream of [this.microphone, this.camera]) if (stream) this.#unshare(stream);
  }

  /** Sizes our video for each person, after checking their connection when `measure` is set. */
  async #adapt(measure = true): Promise<void> {
    const camera = this.camera;
    const track = camera?.getVideoTracks()[0];
    if (!camera || !track) return;
    const viewers = [...this.#shared].filter(([, streams]) => streams.has(camera));
    for (const [peer] of viewers) {
      const connection = this.#transport.connection(peer);
      const sender = connection?.getSenders().find((candidate) => candidate.track === track);
      if (!connection || !sender) continue;
      try {
        const { width = 640, height = 360 } = track.getSettings();
        if (measure) await this.#measure(peer, connection, viewers.length, Math.min(width, height));
        const step = this.qualityFor(peer);
        await this.#apply(sender, encodingFor(step, viewers.length, Math.min(width, height)));
      } catch {
        // The connection closed during the check.
      }
    }
  }

  async #measure(peer: PeerId, connection: RTCPeerConnection, viewers: number, lines: number) {
    let loss = 0;
    for (const report of (await connection.getStats()).values()) {
      if (report.type === 'remote-inbound-rtp') loss = Math.max(loss, report.fractionLost ?? 0);
    }
    const quality = this.#quality.get(peer) ?? { step: 0, good: 0 };
    quality.good = loss < 0.02 ? quality.good + 1 : 0;
    // Stepping down starts from what they are really getting.
    const current = Math.max(quality.step, bestStep(viewers, lines));
    const step = nextQuality(current, loss, quality.good);
    if (step !== current) quality.good = 0;
    quality.step = step;
    this.#quality.set(peer, quality);
  }

  async #apply(sender: RTCRtpSender, settings: ReturnType<typeof encodingFor>) {
    const parameters = sender.getParameters();
    const encoding = parameters.encodings[0];
    if (!encoding) return;
    const { maxBitrate, scaleResolutionDownBy } = encoding;
    if (maxBitrate === settings.maxBitrate && scaleResolutionDownBy === settings.scale) return;
    encoding.maxBitrate = settings.maxBitrate;
    encoding.scaleResolutionDownBy = settings.scale;
    encoding.active = settings.active;
    await sender.setParameters(parameters);
  }
}
