import { MAX_AVATAR_BYTES } from '@openparty/protocol';

const SIZE = 128;
const ACCEPTED = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif'];
const MAX_FILE_BYTES = 20 * 1024 * 1024;

export class AvatarError extends Error {}

/**
 * Crops, shrinks and re-encodes a picture. Re-encoding also removes hidden data such as
 * the place where a photo was taken. Returns base64 WebP.
 */
export async function makeAvatar(file: Blob): Promise<string> {
  if (!ACCEPTED.includes(file.type) || file.size > MAX_FILE_BYTES) throw new AvatarError();
  let image: ImageBitmap;
  try {
    image = await createImageBitmap(file);
  } catch {
    throw new AvatarError();
  }
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const side = Math.min(image.width, image.height);
  const [x, y] = [(image.width - side) / 2, (image.height - side) / 2];
  canvas.getContext('2d')?.drawImage(image, x, y, side, side, 0, 0, SIZE, SIZE);
  image.close();
  for (const quality of [0.85, 0.7, 0.5, 0.3]) {
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/webp', quality),
    );
    // Browsers that cannot write WebP return a PNG instead.
    if (blob?.type !== 'image/webp') throw new AvatarError();
    if (blob.size <= MAX_AVATAR_BYTES) {
      let binary = '';
      for (const byte of new Uint8Array(await blob.arrayBuffer())) {
        binary += String.fromCharCode(byte);
      }
      return btoa(binary);
    }
  }
  throw new AvatarError();
}
