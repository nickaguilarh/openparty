import { RISE_MS } from '../messages.ts';
import { h } from '../ui/dom.ts';
import { draw, drawCameras, type Face, gridSize, HEIGHT, type Picture, WIDTH } from './frame.ts';

const FRAME_MS = 50;
/** For a picture that only has to be ready for the click that floats it. */
const IDLE_FRAME_MS = 1000;
const MESSAGE_MS = 12_000;
/** How long a click may wait for the picture. Browsers forget the click soon after. */
const READY_MS = 600;

export interface VideoFloatPerson extends Omit<Face, 'avatar' | 'camera'> {
  id: string;
  /** Base64 WebP, as profiles carry it. */
  avatar?: string | undefined;
  camera?: MediaStream | undefined;
  reaction?: { emoji: string; key: string } | undefined;
}

export interface VideoFloatView {
  people: VideoFloatPerson[];
  /** Stays for as long as it is true. */
  notice: string | undefined;
  /** Whose cameras are on screen, in the order of their places. */
  shown: readonly string[];
  /** Shown for a while after it arrives. */
  message: { key: string; name: string; color: string; text: string } | undefined;
  micOff: string | undefined;
}

/**
 * The floating view for browsers without Document Picture-in-Picture, such as Safari. Only a
 * video can float there, so the party is drawn on a canvas and the canvas is played as one.
 */
export class VideoFloat {
  static readonly supported =
    typeof document !== 'undefined' &&
    document.pictureInPictureEnabled === true &&
    'captureStream' in HTMLCanvasElement.prototype;

  // Never put in the page: a canvas on screen is only captured while the window is painted.
  readonly #canvas = h('canvas', { width: WIDTH, height: HEIGHT });
  /** Only the cameras, for the chat at the side of the film. */
  readonly #grid = h('canvas', gridSize(0));
  /** Videos must be in the page to play, but need not be seen. */
  readonly #home = h('div', { ariaHidden: 'true' });
  readonly #cameras = new Map<string, HTMLVideoElement>();
  readonly #avatars = new Map<string, HTMLImageElement>();
  #video: HTMLVideoElement | undefined;
  #view: VideoFloatView | undefined;
  #message: { key: string; at: number } | undefined;
  /** Reactions still floating up, oldest first. */
  #rising: { key: string; emoji: string; name: string; color: string; at: number }[] = [];
  #sent = 0;
  #lastReaction = new Set<string>();
  #stopClock: (() => void) | undefined;
  #closed = false;
  /** Someone else is showing our picture, so it must keep being drawn. */
  #shared = false;
  /** The picture we lent floats now. */
  #lentFloating = false;
  #drawnAt = Number.NEGATIVE_INFINITY;
  #gridEmpty = false;

  /** `ownWindow` is false where this window floats something else, and only lends the picture. */
  constructor(
    private readonly onOpen: () => void,
    private readonly ownWindow = true,
  ) {
    this.#home.style.cssText =
      'position:fixed;left:0;bottom:0;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none';
  }

  get #floating(): boolean {
    return this.#video !== undefined && document.pictureInPictureElement === this.#video;
  }

  update(view: VideoFloatView): void {
    if (this.#closed) return;
    this.#view = view;
    const key = view.message?.key;
    if (key && key !== this.#message?.key) this.#message = { key, at: performance.now() };
    this.#collect(view);
    // The video has to be ready before the click, so it is made as soon as there is a party.
    if (this.ownWindow && !this.#video) this.#prepare();
    else if (this.ownWindow && !this.#stopClock) this.#paint();
  }

  /** Lends the picture and the cameras, and keeps drawing them until `unshare`. */
  share(): MediaStream[] {
    this.#shared = true;
    this.#gridEmpty = false;
    this.#mount();
    this.#startClock();
    this.#paint();
    const streams = [this.#canvas.captureStream(), this.#grid.captureStream()];
    // The stream only carries frames drawn after someone started listening.
    for (const delay of [0, 100, 500]) setTimeout(() => this.#paint(), delay);
    return streams;
  }

  unshare(): void {
    this.#shared = false;
    this.#lentFloating = false;
    if (!this.#floating) this.#rest();
  }

  setLentFloating(on: boolean): void {
    this.#lentFloating = on;
    this.#paint();
  }

  /** Must be called from a click. */
  async toggle(): Promise<void> {
    if (this.#floating) {
      await document.exitPictureInPicture();
      return;
    }
    const video = this.#video ?? this.#prepare();
    this.#paint();
    try {
      if (video.readyState === 0) await this.#ready(video);
      await video.requestPictureInPicture();
    } catch (error) {
      console.warn('[OpenParty] Picture in Picture did not open:', error);
    }
  }

  close(): void {
    this.#closed = true;
    if (this.#floating) void document.exitPictureInPicture().catch(() => {});
    this.#rest();
    const stream = this.#video?.srcObject;
    if (stream instanceof MediaStream) for (const track of stream.getTracks()) track.stop();
    if (this.#video) this.#video.srcObject = null;
    this.#home.remove();
  }

  #prepare(): HTMLVideoElement {
    const video = h('video', { muted: true, playsInline: true, autoplay: true });
    this.#video = video;
    this.#home.append(video);
    this.#mount();
    this.#paint();
    video.srcObject = this.#canvas.captureStream();
    void video.play().catch(() => {});
    video.addEventListener('enterpictureinpicture', () => {
      this.#startClock();
      this.#paint();
      this.onOpen();
    });
    video.addEventListener('leavepictureinpicture', () => {
      if (!this.#shared) this.#rest();
    });
    // The small window has a pause button, and a paused picture would be a frozen party.
    video.addEventListener('pause', () => {
      if (!this.#closed) void video.play().catch(() => {});
    });
    // The stream only carries frames drawn after someone started listening.
    for (const delay of [0, 100, 500, 1500]) setTimeout(() => this.#paint(), delay);
    return video;
  }

  #mount(): void {
    if (this.#home.isConnected) return;
    document.body.append(this.#home);
    for (const font of ['800 32px Gabarito', '400 32px "Atkinson Next"']) {
      void document.fonts?.load(font);
    }
  }

  #ready(video: HTMLVideoElement): Promise<void> {
    return new Promise((resolve) => {
      const done = () => resolve();
      video.addEventListener('loadedmetadata', done, { once: true });
      setTimeout(done, READY_MS);
      this.#paint();
    });
  }

  #startClock(): void {
    this.#stopClock?.();
    const tick = () => this.#paint(false);
    const worker = new Worker(new URL('./clock.worker.ts', import.meta.url), { type: 'module' });
    let timer: ReturnType<typeof setInterval> | undefined;
    worker.onmessage = tick;
    worker.onerror = () => {
      timer ??= setInterval(tick, FRAME_MS);
    };
    worker.postMessage(FRAME_MS);
    this.#stopClock = () => {
      worker.terminate();
      clearInterval(timer);
    };
  }

  /** Stops redrawing and lets go of the cameras while nothing floats. */
  #rest(): void {
    this.#stopClock?.();
    this.#stopClock = undefined;
    for (const id of [...this.#cameras.keys()]) this.#release(id);
  }

  /** Each picture drawn is also compressed, so only what someone sees is drawn at full speed. */
  #paint(now = true): void {
    const view = this.#view;
    if (!view || this.#closed) return;
    const seen = this.#floating || this.#lentFloating;
    const due = now || seen || performance.now() - this.#drawnAt >= IDLE_FRAME_MS;
    const grid = this.#shared && !(this.#gridEmpty && view.shown.length === 0);
    if (!due && !grid) return;
    const { picture, faces } = this.#picture(view);
    if (due) this.#drawPicture(picture);
    if (grid) this.#drawGrid(view.shown.flatMap((id) => faces.get(id) ?? []));
  }

  #drawPicture(picture: Picture): void {
    this.#drawnAt = performance.now();
    // Safari reports a change to a whole canvas only once until the window is painted again, so
    // a hidden window would send one frame and stop. Setting the size starts over.
    this.#canvas.width = WIDTH;
    const context = this.#canvas.getContext('2d');
    if (context) draw(context, picture);
  }

  #drawGrid(cameras: Face[]): void {
    this.#gridEmpty = cameras.length === 0;
    const { width, height } = gridSize(cameras.length);
    this.#grid.width = width;
    this.#grid.height = height;
    const grid = this.#grid.getContext('2d');
    if (grid) drawCameras(grid, cameras);
  }

  /** Each new reaction starts floating, even while an older one is still on its way. */
  #collect({ people }: VideoFloatView): void {
    const now = performance.now();
    this.#rising = this.#rising.filter(({ at }) => now - at < RISE_MS);
    const current = new Set<string>();
    for (const { name, color, reaction } of people) {
      if (!reaction) continue;
      current.add(reaction.key);
      if (this.#lastReaction.has(reaction.key)) continue;
      this.#rising.push({ ...reaction, name, color, at: now });
    }
    this.#lastReaction = current;
  }

  #picture(view: VideoFloatView): { picture: Picture; faces: Map<string, Face> } {
    const ids = new Set(view.people.filter((person) => person.camera).map((person) => person.id));
    for (const id of [...this.#cameras.keys()]) if (!ids.has(id)) this.#release(id);
    const faces = new Map(
      view.people.map(({ id, avatar, camera, reaction, ...face }): [string, Face] => [
        id,
        {
          ...face,
          avatar: avatar ? this.#avatar(avatar) : undefined,
          camera: camera ? this.#camera(id, camera) : undefined,
        },
      ]),
    );
    const recent = this.#message && performance.now() - this.#message.at < MESSAGE_MS;
    const caption = view.notice ? { text: view.notice } : recent ? view.message : undefined;
    const now = performance.now();
    const rising = this.#rising
      .map(({ emoji, name, color, at }, index) => ({
        emoji,
        name,
        color,
        progress: (now - at) / RISE_MS,
        lane: (index + this.#sent) % 3,
      }))
      .filter(({ progress }) => progress < 1);
    const picture = { faces: [...faces.values()], caption, micOff: view.micOff, rising };
    return { picture, faces };
  }

  #camera(id: string, stream: MediaStream): HTMLVideoElement {
    let video = this.#cameras.get(id);
    if (!video) {
      video = h('video', { muted: true, playsInline: true, autoplay: true });
      this.#cameras.set(id, video);
      this.#home.append(video);
    }
    if (video.srcObject !== stream) {
      video.srcObject = stream;
      void video.play().catch(() => {});
    }
    return video;
  }

  #release(id: string): void {
    const video = this.#cameras.get(id);
    if (!video) return;
    video.srcObject = null;
    video.remove();
    this.#cameras.delete(id);
  }

  #avatar(data: string): HTMLImageElement {
    let image = this.#avatars.get(data);
    if (!image) {
      image = h('img', { src: `data:image/webp;base64,${data}`, alt: '' });
      this.#avatars.set(data, image);
    }
    return image;
  }
}
