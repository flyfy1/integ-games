/**
 * The progress API for local development, in memory (src/core/progress-mock.ts: the real merge and limits).
 *
 *   npx vite-node scripts/progress-mock-server.ts        (listens on 127.0.0.1:8104, where `npm run dev` looks)
 *
 * Any session token `dev-<n>` is user n ("Player n"): in the browser console run
 * `localStorage.setItem('integ-games:session', 'dev-1')` and reload. Data lives until the process stops.
 */
import { createServer } from 'node:http';
import { MockProgressServer } from '../src/core/progress-mock';

const port = Number(process.env.PORT ?? 8104);
const server = new MockProgressServer();
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, content-type', 'Access-Control-Allow-Methods': 'GET, PUT, POST, DELETE, OPTIONS' };

createServer((request, response) => {
  const chunks: Buffer[] = [];
  request.on('data', (chunk: Buffer) => chunks.push(chunk));
  request.on('end', () => {
    const path = (request.url ?? '/').replace(/\?.*$/, ''), authorization = request.headers.authorization ?? null;
    const token = (authorization ?? '').replace(/^Bearer\s+/i, ''), dev = /^dev-(\d+)$/.exec(token);
    if (dev && !server.sessions.has(token)) server.signIn({ id: Number(dev[1]), name: `Player ${dev[1]}` }, token);
    // The rest of the arcade's API, just enough for the shell: an empty leaderboard, scores accepted, logout.
    if (request.method === 'GET' && path === '/api/leaderboard') { response.writeHead(200, { ...cors, 'Content-Type': 'application/json' }).end('[]'); return; }
    if (request.method === 'POST' && (path === '/api/scores' || path === '/api/logout')) { response.writeHead(204, cors).end(); return; }
    const reply = server.handle(request.method ?? 'GET', path, authorization, Buffer.concat(chunks).toString('utf8'));
    if (reply === 'network') { response.destroy(); return; }
    console.log(`${request.method} ${path} → ${reply.status}`);
    response.writeHead(reply.status, reply.headers).end(reply.body);
  });
}).listen(port, '127.0.0.1', () => console.log(`progress mock API on http://127.0.0.1:${port} (tokens: dev-1, dev-2, …)`));
