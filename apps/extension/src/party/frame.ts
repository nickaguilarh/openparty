/**
 * Draws the floating view on a canvas, for browsers whose small window can only show video.
 * Cameras get all the room there is; everyone else becomes a label.
 */

export const WIDTH = 960;
export const HEIGHT = 540;

const NOCHE = '#14212f';
const PANTALLA = '#bfe1f6';
const PAPEL = '#f3f5f8';
const SUAVE = '#b9c6d6';
const VEIL = 'rgba(20, 33, 47, 0.85)';
const DISPLAY = 'Gabarito, system-ui, sans-serif';
const TEXT = '"Atkinson Next", system-ui, sans-serif';
const CAPTION = 68;
const HEIGHTS = [0.86, 0.97, 0.9, 1];

export interface Face {
  name: string;
  color: string;
  self: boolean;
  /** Written beside the name when the person needs waiting for. */
  state?: string | undefined;
  speaking?: boolean | undefined;
  avatar?: HTMLImageElement | undefined;
  /** Set while the person shows a camera, even before its first picture arrives. */
  camera?: HTMLVideoElement | undefined;
}

export interface Picture {
  faces: Face[];
  caption?: { name?: string; color?: string; text: string } | undefined;
  /** Written in a corner while your microphone is off. */
  micOff?: string | undefined;
  /** Reactions on their way up the right side. `progress` runs from 0 to 1. */
  rising?: { emoji: string; name: string; color: string; progress: number; lane: number }[];
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Who gets a large tile, who a small one, and who only a label. */
export function arrange<F extends { self: boolean; camera?: unknown }>(faces: readonly F[]) {
  const cameras = faces.filter((face) => face.camera);
  const friends = cameras.filter((face) => !face.self);
  if (cameras.length === 0) return { tiles: [], inset: undefined, labels: [], row: [...faces] };
  return {
    tiles: friends.length > 0 ? friends : cameras,
    // You know how you look, so your own camera stays small beside your friends.
    inset: friends.length > 0 ? cameras.find((face) => face.self) : undefined,
    labels: faces.filter((face) => !face.camera && !face.self),
    row: [],
  };
}

/** Equal tiles filling the box, with a shorter last row centered. */
export function grid(count: number, { x, y, width, height }: Box, gap = 8): Box[] {
  const columns = Math.ceil(Math.sqrt(count));
  const rows = Math.ceil(count / columns);
  const tile = {
    width: (width - gap * (columns - 1)) / columns,
    height: (height - gap * (rows - 1)) / rows,
  };
  return Array.from({ length: count }, (_, index) => {
    const row = Math.floor(index / columns);
    const inRow = row === rows - 1 ? count - row * columns : columns;
    const indent = ((columns - inRow) * (tile.width + gap)) / 2;
    return {
      x: x + indent + (index % columns) * (tile.width + gap),
      y: y + row * (tile.height + gap),
      ...tile,
    };
  });
}

/** The part of a picture that fills a box without stretching. */
export function cover(width: number, height: number, box: Box): Box {
  const scale = Math.max(box.width / width, box.height / height);
  const part = { width: box.width / scale, height: box.height / scale };
  return { x: (width - part.width) / 2, y: (height - part.height) / 2, ...part };
}

type Context = CanvasRenderingContext2D;

function fit(context: Context, text: string, width: number): string {
  if (context.measureText(text).width <= width) return text;
  const letters = [...text];
  while (letters.length > 0 && context.measureText(`${letters.join('')}…`).width > width) {
    letters.pop();
  }
  return `${letters.join('')}…`;
}

function shape(context: Context, box: Box, top: number, bottom: number): void {
  context.beginPath();
  context.roundRect(box.x, box.y, box.width, box.height, [top, top, bottom, bottom]);
}

/** The brand's arcs over someone who is speaking. */
function arcs(context: Context, x: number, y: number, radius: number, step: number): void {
  context.strokeStyle = PANTALLA;
  context.lineWidth = Math.max(3, step / 3);
  for (const extra of [step, step * 2]) {
    context.beginPath();
    context.arc(x, y, radius + extra, Math.PI, Math.PI * 2);
    context.stroke();
  }
}

/** A name on its own dark ground, so it reads over any picture. Returns its height. */
function label(context: Context, face: Face, x: number, y: number, size: number, max: number) {
  const height = size * 1.5;
  const mark = face.speaking ? size : 0;
  context.font = `800 ${size}px ${DISPLAY}`;
  const written = face.state ? `${face.name} · ${face.state}` : face.name;
  const text = fit(context, written, max - size - mark);
  const width = context.measureText(text).width + size + mark;
  shape(context, { x, y, width, height }, height / 2, height / 2);
  context.fillStyle = VEIL;
  context.fill();
  if (face.speaking) arcs(context, x + size * 0.8, y + height * 0.66, 2, size * 0.2);
  context.fillStyle = face.color;
  context.textAlign = 'left';
  context.fillText(text, x + size / 2 + mark, y + height / 2);
  return height;
}

/** The seat's figure: a head in the person's color, with their picture or first letter. */
function figure(context: Context, face: Face, box: Box): void {
  shape(context, box, box.width / 2, Math.min(12, box.height / 4));
  context.fillStyle = face.color;
  context.fill();
  context.save();
  context.clip();
  const middle = box.x + box.width / 2;
  if (face.avatar?.complete && face.avatar.naturalWidth > 0) {
    const size = box.width - 12;
    context.beginPath();
    context.arc(middle, box.y + box.width / 2, size / 2, 0, Math.PI * 2);
    context.clip();
    context.drawImage(face.avatar, box.x + 6, box.y + 6, size, size);
  } else {
    context.fillStyle = NOCHE;
    context.textAlign = 'center';
    context.font = `800 ${Math.round(box.width * 0.45)}px ${DISPLAY}`;
    context.fillText([...face.name][0]?.toUpperCase() ?? '?', middle, box.y + box.width / 2);
  }
  context.restore();
}

function tile(context: Context, face: Face, box: Box, size: number): void {
  const radius = Math.min(40, box.width / 5);
  context.save();
  shape(context, box, radius, 14);
  context.fillStyle = NOCHE;
  context.fill();
  context.clip();
  const video = face.camera;
  if (video && video.videoWidth > 0 && video.readyState >= 2) {
    const from = cover(video.videoWidth, video.videoHeight, box);
    if (face.self) {
      context.translate(box.x * 2 + box.width, 0);
      context.scale(-1, 1);
    }
    context.drawImage(
      video,
      from.x,
      from.y,
      from.width,
      from.height,
      box.x,
      box.y,
      box.width,
      box.height,
    );
  } else {
    const width = Math.min(box.width * 0.4, box.height * 0.5);
    const height = width * 1.4;
    figure(context, face, {
      x: box.x + (box.width - width) / 2,
      y: box.y + box.height - height,
      width,
      height,
    });
  }
  context.restore();
  label(context, face, box.x + 14, box.y + box.height - size * 1.5 - 14, size, box.width - 28);
}

/** Without cameras, the people sit in front of the screen as they do everywhere else. */
function row(context: Context, faces: Face[], area: Box): void {
  const slot = area.width / faces.length;
  const width = Math.min(176, slot - 20);
  const size = faces.length > 4 ? 24 : 34;
  faces.forEach((face, index) => {
    const full = (area.height - size * 2 - 90) * (HEIGHTS[index % HEIGHTS.length] ?? 1);
    const height = face.state ? Math.min(full, width * 0.8) : full;
    const middle = area.x + slot * index + slot / 2;
    const top = area.y + area.height - height;
    figure(context, face, { x: middle - width / 2, y: top, width, height });
    if (face.speaking) arcs(context, middle, top + width / 2, width / 2, Math.min(18, width / 8));

    let line = top - (face.speaking ? 58 : 26);
    context.textAlign = 'center';
    if (face.state) {
      context.font = `400 ${size - 8}px ${TEXT}`;
      context.fillStyle = SUAVE;
      context.fillText(fit(context, face.state, slot - 8), middle, line);
      line -= size;
    }
    context.font = `800 ${size}px ${DISPLAY}`;
    context.fillStyle = face.color;
    context.fillText(fit(context, face.name, slot - 8), middle, line);
  });
}

function caption(context: Context, { name, color, text }: NonNullable<Picture['caption']>): void {
  const middle = HEIGHT - CAPTION / 2;
  context.textAlign = 'left';
  let x = 20;
  if (name) {
    context.font = `800 32px ${DISPLAY}`;
    context.fillStyle = color ?? PAPEL;
    const author = fit(context, name, WIDTH / 3);
    context.fillText(author, x, middle);
    x += context.measureText(author).width + 14;
  }
  context.font = `400 32px ${TEXT}`;
  context.fillStyle = PAPEL;
  context.fillText(fit(context, text, WIDTH - x - 20), x, middle);
}

function rise(context: Context, each: NonNullable<Picture['rising']>[number], floor: number) {
  const x = WIDTH - 90 - each.lane * 130;
  const y = floor - 70 - each.progress * floor * 0.72;
  context.save();
  // Fades in quickly and out slowly.
  context.globalAlpha = Math.min(1, each.progress * 12, (1 - each.progress) * 3);
  context.textAlign = 'center';
  context.font = `72px ${TEXT}`;
  context.fillStyle = PAPEL;
  context.fillText(each.emoji, x, y);
  context.font = `800 22px ${DISPLAY}`;
  const name = fit(context, each.name, 110);
  const width = context.measureText(name).width + 24;
  shape(context, { x: x - width / 2, y: y + 40, width, height: 32 }, 16, 16);
  context.fillStyle = VEIL;
  context.fill();
  context.fillStyle = each.color;
  context.fillText(name, x, y + 56);
  context.restore();
}

const GRID = { width: 640, tile: 240, gap: 6 };

/** The size of the picture with only the cameras, two to a row. */
export function gridSize(count: number): { width: number; height: number } {
  const rows = Math.max(1, Math.ceil(count / 2));
  // A camera alone gets the whole width.
  const tile = count === 1 ? GRID.tile * 2 : GRID.tile;
  return { width: GRID.width, height: rows * tile + (rows - 1) * GRID.gap };
}

/** The cameras of the chat at the side of the film. */
export function drawCameras(context: Context, faces: readonly Face[]): void {
  const size = gridSize(faces.length);
  context.textBaseline = 'middle';
  context.fillStyle = NOCHE;
  context.fillRect(0, 0, size.width, size.height);
  for (const [index, box] of grid(faces.length, { x: 0, y: 0, ...size }, GRID.gap).entries()) {
    const face = faces[index];
    if (face) tile(context, face, box, 26);
  }
}

export function draw(context: Context, picture: Picture): void {
  context.textBaseline = 'middle';
  context.fillStyle = NOCHE;
  context.fillRect(0, 0, WIDTH, HEIGHT);
  // Words get a strip of their own, so they never cover a face.
  const area = { x: 0, y: 0, width: WIDTH, height: HEIGHT - (picture.caption ? CAPTION : 0) };
  const { tiles, inset, labels, row: seated } = arrange(picture.faces);

  if (seated.length > 0) row(context, seated, area);
  const size = tiles.length > 1 ? 28 : 34;
  for (const [index, box] of grid(tiles.length, area).entries()) {
    const face = tiles[index];
    if (face) tile(context, face, box, size);
  }
  if (inset) {
    const box = { x: WIDTH - 232, y: area.height - 174, width: 216, height: 158 };
    tile(context, inset, box, 22);
  }
  let y = 16;
  for (const face of labels) y += label(context, face, 16, y, 26, WIDTH / 2) + 8;
  if (picture.micOff) {
    context.font = `800 24px ${DISPLAY}`;
    const width = context.measureText(picture.micOff).width + 32;
    shape(context, { x: WIDTH - width - 16, y: 16, width, height: 40 }, 20, 20);
    context.fillStyle = VEIL;
    context.fill();
    context.fillStyle = PAPEL;
    context.textAlign = 'center';
    context.fillText(picture.micOff, WIDTH - width / 2 - 16, 36);
  }
  if (picture.caption) caption(context, picture.caption);
  for (const each of picture.rising ?? []) rise(context, each, area.height);
}
