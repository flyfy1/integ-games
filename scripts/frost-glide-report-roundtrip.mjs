#!/usr/bin/env node
/**
 * Frost Glide: one real-browser round trip of the anonymous difficulty reports, against a backend on this machine.
 *
 * The game only reports from https://games.integ.life with the site analytics started (report.ts, mayReport), and
 * the backend only answers that origin. Nothing in the shipped code is switched off for this test. Instead the test
 * browser is started so that the production names lead to this machine:
 *   - Chromium's --host-resolver-rules maps games.integ.life and games-api.integ.life to a local TLS port, and every
 *     other name to "not found", so no request of this browser can reach the real site, the real API or Google;
 *   - --proxy-server=direct:// keeps a system proxy from resolving names instead (with the rule above, a browser
 *     that still went through a proxy could reach nothing at all, so a mistake here fails closed);
 *   - a throwaway self-signed certificate serves that port, accepted through --ignore-certificate-errors;
 *   - behind it, games.integ.life is the production build in dist/, and games-api.integ.life is forwarded to the
 *     local backend: each request is sent on with the method, path, headers and body it came with, and the
 *     backend's status, headers and body go back as they are. The forwarder answers nothing itself, so the CORS
 *     answers are the Go handler's.
 * So the page really is on the production origin, the gate opens the way it does for a visitor (the site's own
 * analytics start-up sets its flag), and the browser does its own CORS preflight and POST against the real Go
 * handler. A visitor cannot do this to the real site: it takes launch flags on their own browser, and then their
 * reports go to their own machine.
 *
 *   npm run build
 *   (cd backend && GAMES_ADDR=127.0.0.1:8177 GAMES_DB_PATH=/tmp/agent-tasks/frost-glide/join/join.db go run .) &
 *   API=http://127.0.0.1:8177 node scripts/frost-glide-report-roundtrip.mjs
 */
import { chromium } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { tmpdir } from 'node:os';
import { extname, join, normalize, resolve } from 'node:path';

const api = new URL(process.env.API ?? '');
if (!['127.0.0.1', 'localhost'].includes(api.hostname) || api.protocol !== 'http:') { console.error('set API to a local backend, e.g. API=http://127.0.0.1:8177'); process.exit(2); }
const dist = resolve(process.env.DIST ?? 'dist');
if (!existsSync(join(dist, 'index.html'))) { console.error(`no build in ${dist}: run npm run build first`); process.exit(2); }
const port = Number(process.env.TLS_PORT ?? 8443);
const SITE = 'games.integ.life', API_HOST = 'games-api.integ.life';
const problems = [];
const check = (ok, what) => { if (!ok) { problems.push(what); console.log(`FAIL ${what}`); } };

const dir = mkdtempSync(join(tmpdir(), 'fg-roundtrip-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', `/CN=${SITE}`, '-addext', `subjectAltName=DNS:${SITE},DNS:${API_HOST}`, '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem')], { stdio: 'ignore' });
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
/** What reached the backend through the pipe: method, path, the CORS request headers, and the answer. */
const apiLog = [];
const server = https.createServer({ key: readFileSync(join(dir, 'key.pem')), cert: readFileSync(join(dir, 'cert.pem')) }, (req, res) => {
  const host = (req.headers.host ?? '').replace(/:\d+$/, '');
  if (host === API_HOST) {
    const entry = { method: req.method, path: req.url, origin: req.headers.origin, asksMethod: req.headers['access-control-request-method'], asksHeaders: req.headers['access-control-request-headers'], cookie: req.headers.cookie, authorization: req.headers.authorization, referer: req.headers.referer, body: '' };
    apiLog.push(entry);
    const up = http.request({ host: api.hostname, port: api.port, method: req.method, path: req.url, headers: req.headers }, (back) => {
      entry.status = back.statusCode; entry.allowOrigin = back.headers['access-control-allow-origin']; entry.allowHeaders = back.headers['access-control-allow-headers']; entry.allowMethods = back.headers['access-control-allow-methods'];
      res.writeHead(back.statusCode, back.headers); back.pipe(res);
    });
    up.on('error', (e) => { entry.status = `backend unreachable: ${e.message}`; res.writeHead(502); res.end(); });
    req.on('data', (c) => { entry.body += c; });
    req.pipe(up);
    return;
  }
  if (host !== SITE) { res.writeHead(421); res.end(); return; }
  const path = normalize(decodeURIComponent(new URL(req.url, `https://${SITE}`).pathname));
  let file = join(dist, path);
  if (!file.startsWith(dist) || !existsSync(file) || statSync(file).isDirectory()) file = existsSync(join(file, 'index.html')) && file.startsWith(dist) ? join(file, 'index.html') : join(dist, 'index.html');
  res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
  res.end(readFileSync(file));
});
await new Promise((done) => server.listen(port, '127.0.0.1', done));

const browser = await chromium.launch({
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
  // No proxy: behind one, names are resolved by the proxy and the rules below would not apply. (The headless shell
  // ignores --no-proxy-server and follows the system proxy; --proxy-server=direct:// is the form it honours.)
  args: ['--proxy-server=direct://', '--no-proxy-server', `--host-resolver-rules=MAP ${SITE} 127.0.0.1:${port}, MAP ${API_HOST} 127.0.0.1:${port}, MAP * ~NOTFOUND`, '--ignore-certificate-errors']
});
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'en-US', serviceWorkers: 'block' });
const page = await context.newPage();
const pageErrors = [], elsewhere = new Set(), posts = [];
page.on('pageerror', (e) => pageErrors.push(e.message));
page.on('request', (r) => { const h = new URL(r.url()).hostname; if (h && h !== SITE && h !== API_HOST) elsewhere.add(h); });
page.on('response', (r) => { if (r.url().includes('/api/puzzle-stats')) posts.push({ method: r.request().method(), url: r.url(), status: r.status(), body: r.request().postData() }); });
const fg = (fn, arg) => page.evaluate(([f, a]) => { const t = document.querySelector('[data-frost-glide]').__fg; return new Function('t', 'a', `return (${f})(t, a)`)(t, a); }, [fn.toString(), arg]);
const ARROW = { U: 'ArrowUp', D: 'ArrowDown', L: 'ArrowLeft', R: 'ArrowRight' };
const aggregate = async () => { const r = await fetch(new URL('/api/puzzle-stats?game=frost-glide', api)); return { status: r.status, rows: await r.json() }; };

try {
  const before = await aggregate();
  await page.goto(`https://${SITE}/play/frost-glide`);
  await page.waitForFunction(() => !!document.querySelector('[data-frost-glide]')?.__fg, null, { timeout: 15000 });
  const where = await page.evaluate(() => ({ origin: location.origin, started: window.integAnalyticsStarted === true, secure: window.isSecureContext }));
  console.log(`page: ${where.origin}, analytics started by the site itself: ${where.started}, secure context: ${where.secure}`);
  check(where.origin === `https://${SITE}` && where.started, 'the page is on the production origin with the send gate open');
  const lv = await fg((t) => { const s = t.stats().levels[t.level - 1]; return { id: s.id, code: s.level, par: s.par, sol: t.solution() }; });
  const had = before.rows.find((r) => r.level === lv.id);
  await page.waitForTimeout(1500); // thinking
  await page.keyboard.press(ARROW[lv.sol[0]]);
  await page.keyboard.press('h'); await page.keyboard.press('z'); // a hint and an undo on the way
  for (const d of lv.sol) { await page.keyboard.press(ARROW[d]); await page.waitForFunction(() => document.querySelector('[data-frost-glide]').__fg.pending === 0); }
  await page.waitForFunction(() => document.querySelector('[data-frost-glide]').dataset.screen === 'win', null, { timeout: 6000 });
  for (let i = 0; i < 100 && posts.length < 2; i++) await page.waitForTimeout(50);
  const first = (await fg((t, n) => t.stats().levels.find((l) => l.id === n), lv.id)).first;
  const stored = await page.evaluate((id) => JSON.parse(localStorage.getItem('integ-games:v1:game:frost-glide:save')).stats[id], lv.id);
  console.log(`played ${lv.code} (id ${lv.id}, par ${lv.par}): first clear ${JSON.stringify(first)}`);
  console.log('browser, responses seen by the page:');
  for (const p of posts) console.log(`  ${p.method} ${p.url} ${p.body} -> ${p.status}`);
  console.log('backend side of the pipe, in order of arrival:');
  for (const e of apiLog) console.log(`  ${e.method} ${e.path} origin=${e.origin}${e.asksMethod ? ` access-control-request-method=${e.asksMethod} access-control-request-headers=${e.asksHeaders}` : ''}${e.body ? ` body=${e.body}` : ''} -> ${e.status} allow-origin=${e.allowOrigin ?? '(none)'}${e.asksMethod ? ` allow-headers=${e.allowHeaders} allow-methods=${e.allowMethods}` : ''}`);
  const options = apiLog.filter((e) => e.method === 'OPTIONS'), sent = apiLog.filter((e) => e.method === 'POST');
  check(posts.length === 2 && posts.every((p) => p.method === 'POST' && p.status === 204 && new URL(p.url).hostname === API_HOST), `the page saw two POSTs answered 204 (${posts.map((p) => p.status).join(', ')})`);
  check(options.length >= 1 && options.every((e) => e.status === 204 && e.origin === `https://${SITE}` && e.asksMethod === 'POST' && /content-type/i.test(e.asksHeaders ?? '') && e.allowOrigin === `https://${SITE}`), `the browser's own preflight reached the backend and was allowed (${options.length} OPTIONS)`);
  check(sent.length === 2 && sent.every((e) => e.status === 204 && e.origin === `https://${SITE}` && e.allowOrigin === `https://${SITE}`), 'two POSTs reached the backend from the production origin and were answered 204');
  check(sent.every((e) => !e.cookie && !e.authorization && !e.referer), 'the POSTs carry no cookie, no Authorization and no Referer');
  const want = [{ game: 'frost-glide', level: lv.id, event: 'start', par: lv.par }, { game: 'frost-glide', level: lv.id, event: 'clear', par: lv.par, moves: first.moves, ms: first.ms, hints: first.hints, undos: first.undos, resets: first.resets }];
  check(JSON.stringify(sent.map((e) => JSON.parse(e.body))) === JSON.stringify(want), `the bodies are the start and the first clear: ${JSON.stringify(want)}`);
  check(first.hints === 1 && first.undos === 1 && first.ms >= 1500, 'the first clear counts the hint, the undo and the thinking time');
  check(stored?.sent?.start === true && stored?.sent?.clear === true, `the save remembers both events as sent (${JSON.stringify(stored?.sent)})`);
  const after = await aggregate();
  const row = after.rows.find((r) => r.level === lv.id);
  console.log(`GET ${new URL('/api/puzzle-stats?game=frost-glide', api)} -> ${after.status} row ${JSON.stringify(row ?? null)}`);
  check(!!row && row.starts === (had?.starts ?? 0) + 1 && row.clears === (had?.clears ?? 0) + 1 && row.par === lv.par, 'the aggregate has one more start and one more clear for the level');
  if (row && !had) check(row.median_moves === first.moves && row.median_ms === first.ms && row.avg_hints === 1 && row.avg_undos === 1 && row.avg_resets === 0, 'the row holds exactly the first clear the page recorded');
  // A reload and a replay of the cleared level send nothing more.
  await page.reload();
  await page.waitForFunction(() => !!document.querySelector('[data-frost-glide]')?.__fg, null, { timeout: 15000 });
  await fg((t) => t.start(1));
  for (const d of lv.sol) { await page.keyboard.press(ARROW[d]); await page.waitForFunction(() => document.querySelector('[data-frost-glide]').__fg.pending === 0); }
  await page.waitForTimeout(600);
  check(apiLog.filter((e) => e.method === 'POST').length === 2, `a reload and a replay sent nothing more (${apiLog.filter((e) => e.method === 'POST').length} POSTs in all)`);
  console.log(`names this browser asked for besides the two mapped ones (all answered "not found" by its resolver): ${[...elsewhere].join(', ') || 'none'}`);
  check(pageErrors.length === 0, `no page errors (${pageErrors.join(' | ')})`);
} catch (e) {
  check(false, `the run broke: ${e.message}`);
} finally {
  await browser.close();
  server.close();
}
console.log(problems.length ? `round trip: ${problems.length} problems` : 'round trip: ok');
process.exit(problems.length ? 1 : 0);
