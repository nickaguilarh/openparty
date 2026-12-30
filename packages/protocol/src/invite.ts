import { z } from 'zod';

/** Joins through public relays. `hostId` lets guests recognise the real host. */
export interface RelayInvite {
  kind: 'relay';
  room: string;
  password: string;
  hostId: string;
  /** The host's TURN server, lent to everyone invited. */
  turn?: Turn;
}
/** Manual codes carry a WebRTC offer or answer and work once. */
export interface ManualCode {
  kind: 'offer' | 'answer';
  codeId: string;
  from: string;
  sdp: string;
}
export type Invite = RelayInvite | ManualCode;

const token = z
  .string()
  .min(16)
  .max(128)
  .regex(/^[\w-]+$/);
/** Strict, because a browser refuses to connect at all when given a server it cannot read. */
export const turnSchema = z.object({
  url: z
    .string()
    .max(500)
    .regex(/^turns?:[\w.\-[\]:]+(\?transport=(udp|tcp))?$/i),
  username: z.string().min(1).max(200),
  credential: z.string().min(1).max(200),
});
export type Turn = z.infer<typeof turnSchema>;
const turnFields = z.tuple([
  turnSchema.shape.url,
  turnSchema.shape.username,
  turnSchema.shape.credential,
]);

const relaySchema = z.tuple([token, token, z.string().min(1).max(128)]);
const manualSchema = z.tuple([token, token, z.string().min(10).max(20_000)]);

const PREFIX = { relay: 'op1r', offer: 'op1o', answer: 'op1a' } as const;
const MAX_CODE_LENGTH = 40_000;
const MAX_INFLATED_BYTES = 64 * 1024;

const toBase64Url = (bytes: Uint8Array): string => {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const fromBase64Url = (text: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

export const randomToken = (bytes = 16): string =>
  toBase64Url(crypto.getRandomValues(new Uint8Array(bytes)));

async function deflate(text: string): Promise<Uint8Array> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Stops early, so a tiny code cannot expand into something huge. */
async function inflate(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const reader = stream.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let text = '';
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    total += value.byteLength;
    if (total > MAX_INFLATED_BYTES) {
      await reader.cancel();
      throw new Error('Code is too large');
    }
    text += decoder.decode(value, { stream: true });
  }
}

const pack = async (fields: string[]): Promise<string> =>
  toBase64Url(await deflate(JSON.stringify(fields)));
const unpack = async (body: string): Promise<unknown> =>
  JSON.parse(await inflate(fromBase64Url(body)));

/** Losing the server is better than refusing the whole invite. */
async function unpackTurn(body: string): Promise<Turn | undefined> {
  try {
    const [url, username, credential] = turnFields.parse(await unpack(body));
    return { url, username, credential };
  } catch {
    return undefined;
  }
}

export async function encodeInvite(invite: Invite): Promise<string> {
  const fields =
    invite.kind === 'relay'
      ? [invite.room, invite.password, invite.hostId]
      : [invite.codeId, invite.from, invite.sdp];
  const code = `${PREFIX[invite.kind]}.${await pack(fields)}`;
  if (invite.kind !== 'relay' || !invite.turn) return code;
  // A third part, which versions that do not know it leave alone.
  const { url, username, credential } = invite.turn;
  return `${code}.${await pack([url, username, credential])}`;
}

/** Accepts a bare code or a link with the code after `#`. Returns undefined if invalid. */
export async function decodeInvite(input: string): Promise<Invite | undefined> {
  const compact = input.replace(/\s+/g, '');
  if (compact.length > MAX_CODE_LENGTH) return undefined;
  const code = compact.slice(compact.lastIndexOf('#') + 1);
  const [prefix, body, extra] = code.split('.');
  const kind = (Object.keys(PREFIX) as Invite['kind'][]).find((key) => PREFIX[key] === prefix);
  if (!kind || !body) return undefined;
  try {
    const fields = await unpack(body);
    if (kind === 'relay') {
      const [room, password, hostId] = relaySchema.parse(fields);
      const turn = extra ? await unpackTurn(extra) : undefined;
      return { kind, room, password, hostId, ...(turn ? { turn } : {}) };
    }
    const [codeId, from, sdp] = manualSchema.parse(fields);
    return { kind, codeId, from, sdp };
  } catch {
    return undefined;
  }
}
