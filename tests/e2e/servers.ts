import { createReadStream, statSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocketServer } from 'ws';
import { FILES } from './files.ts';

/** A page with one video, and optional ways to break or decorate it. */
const page = `<!doctype html><title>Test film</title>
<style>body{margin:0;height:100vh;background:#111}video{width:100%;height:80vh}</style>
<video src="/video.webm" controls></video>`;

const framed = `<!doctype html><title>Framed film</title>
<iframe src="/watch?inner" style="width:900px;height:500px"></iframe>`;

export async function startWebServer() {
  const server = createServer((request, response) => {
    if (request.url !== '/video.webm') {
      response.setHeader('content-type', 'text/html');
      response.end(request.url?.startsWith('/framed') ? framed : page);
      return;
    }
    const { size } = statSync(FILES.video);
    const [, from = '0', to = ''] = /bytes=(\d+)-(\d*)/.exec(request.headers.range ?? '') ?? [];
    const start = Number(from);
    const end = to ? Number(to) : size - 1;
    response.writeHead(206, {
      'content-type': 'video/webm',
      'accept-ranges': 'bytes',
      'content-length': end - start + 1,
      'content-range': `bytes ${start}-${end}/${size}`,
    });
    createReadStream(FILES.video, { start, end }).pipe(response);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://localhost:${(server.address() as AddressInfo).port}`,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

interface NostrEvent {
  kind: number;
  tags: string[][];
}
type Filter = { kinds?: number[] } & Record<`#${string}`, string[] | undefined>;

const matches = (event: NostrEvent, filter: Filter) =>
  (!filter.kinds || filter.kinds.includes(event.kind)) &&
  Object.entries(filter)
    .filter(([name]) => name.startsWith('#'))
    .every(([name, values]) =>
      event.tags.some(
        ([tag, value]) => `#${tag}` === name && (values as string[]).includes(value ?? ''),
      ),
    );

/** The part of a Nostr relay that connecting needs. Records everything it receives. */
export async function startRelay() {
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise((resolve) => server.once('listening', resolve));
  const subscriptions = new Map<string, { send: (event: unknown) => void; filters: Filter[] }>();
  const received: string[] = [];
  let sockets = 0;
  server.on('connection', (socket) => {
    const prefix = `${sockets++}/`;
    socket.on('message', (data) => {
      received.push(data.toString());
      const [type, first, ...rest] = JSON.parse(data.toString());
      if (type === 'REQ') {
        subscriptions.set(prefix + first, {
          filters: rest,
          send: (event) => socket.send(JSON.stringify(['EVENT', first, event])),
        });
        socket.send(JSON.stringify(['EOSE', first]));
      }
      if (type === 'CLOSE') subscriptions.delete(prefix + first);
      if (type === 'EVENT') {
        socket.send(JSON.stringify(['OK', first.id, true, '']));
        for (const { send, filters } of subscriptions.values()) {
          if (filters.some((filter) => matches(first, filter))) send(first);
        }
      }
    });
    socket.on('close', () => {
      for (const key of subscriptions.keys()) if (key.startsWith(prefix)) subscriptions.delete(key);
    });
  });
  return {
    url: `ws://localhost:${(server.address() as AddressInfo).port}`,
    received,
    close: () => {
      for (const socket of server.clients) socket.terminate();
      server.close();
    },
  };
}
