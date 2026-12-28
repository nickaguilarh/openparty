const CHECK_MS = 120;
const LOUD = 0.02;
const HOLD_MS = 700;

/** Notices who is speaking from how loud each stream is. Audio is never stored or sent. */
export class SpeechDetector {
  #context: AudioContext | undefined;
  #sources = new Map<
    string,
    {
      stream: MediaStream;
      node: MediaStreamAudioSourceNode;
      analyser: AnalyserNode;
      loudAt: number;
    }
  >();
  #timer: ReturnType<typeof setInterval> | undefined;
  #speaking = '';

  constructor(private readonly onChange: (speaking: Set<string>) => void) {}

  update(streams: Map<string, MediaStream>): void {
    for (const [id, source] of this.#sources) {
      if (streams.get(id) === source.stream) continue;
      source.node.disconnect();
      this.#sources.delete(id);
    }
    for (const [id, stream] of streams) {
      if (this.#sources.has(id) || stream.getAudioTracks().length === 0) continue;
      this.#context ??= new AudioContext();
      const node = this.#context.createMediaStreamSource(stream);
      const analyser = this.#context.createAnalyser();
      analyser.fftSize = 512;
      node.connect(analyser);
      this.#sources.set(id, { stream, node, analyser, loudAt: Number.NEGATIVE_INFINITY });
    }
    if (this.#sources.size > 0) this.#timer ??= setInterval(() => this.#check(), CHECK_MS);
    else this.close();
  }

  close(): void {
    clearInterval(this.#timer);
    this.#timer = undefined;
    for (const { node } of this.#sources.values()) node.disconnect();
    this.#sources.clear();
    void this.#context?.close();
    this.#context = undefined;
    this.#check();
  }

  #check(): void {
    const now = performance.now();
    const speaking = new Set<string>();
    const samples = new Float32Array(512);
    for (const [id, source] of this.#sources) {
      source.analyser.getFloatTimeDomainData(samples);
      const loudness = Math.sqrt(samples.reduce((sum, x) => sum + x * x, 0) / samples.length);
      if (loudness > LOUD) source.loudAt = now;
      if (now - source.loudAt < HOLD_MS) speaking.add(id);
    }
    const key = [...speaking].sort().join();
    if (key === this.#speaking) return;
    this.#speaking = key;
    this.onChange(speaking);
  }
}
