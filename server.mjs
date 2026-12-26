import http from 'node:http';
import {createHash, timingSafeEqual} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {performAction} from './actions.mjs';
import {chat, transcribe, RequestError} from './providers.mjs';

const production = process.env.NODE_ENV === 'production';
const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 3000);
const origin = process.env.APP_ORIGIN;
const password = process.env.APP_PASSWORD;
if (production && (!password || password.length < 24 || !origin || new URL(origin).protocol !== 'https:' || new URL(origin).origin !== origin)) {
  throw new Error('Production requires APP_PASSWORD (24+ characters) and APP_ORIGIN (canonical HTTPS origin).');
}
const digest = value => createHash('sha256').update(value).digest();
const expected = password ? digest('Basic ' + Buffer.from('owner:' + password).toString('base64')) : null;
const assets = new Map([
  ['/', ['index.html', 'text/html']], ['/actions.js', ['actions.js', 'text/javascript']],
  ['/app.js', ['app.js', 'text/javascript']], ['/routes.js', ['routes.js', 'text/javascript']],
  ['/style.css', ['style.css', 'text/css']]
]);
const actions = new Set(['/api/application/send', '/api/video/create', '/api/video/status']);
const costs = new Set([...actions, '/api/chat', '/api/transcribe']);
let active = 0;
let windowStart = 0;
let requestsInWindow = 0;
let stopping = false;

async function readBody(req, limit) {
  if (Number(req.headers['content-length']) > limit) throw new RequestError(413, 'Request exceeds the upload limit.');
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({destroyOnReturn:false})) {
    size += chunk.length;
    if (size > limit) throw new RequestError(413, 'Request exceeds the upload limit.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function dispatch(req, signal) {
  const type = req.headers['content-type'] || '';
  if (req.url === '/api/transcribe') {
    if (!type.startsWith('multipart/form-data;')) throw new RequestError(400, 'Upload an audio file.');
    const raw = await readBody(req, 25 * 1024 * 1024);
    let form;
    try { form = await new Response(raw, {headers:{'Content-Type':type}}).formData(); }
    catch { throw new RequestError(400, 'Invalid upload.'); }
    return transcribe(form, req.headers['x-provider-key'], signal);
  }
  if (type.split(';')[0].trim() !== 'application/json') throw new RequestError(415, 'Use application/json.');
  const input = JSON.parse(await readBody(req, 400000));
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new RequestError(400, 'Expected a JSON object.');
  if (req.url === '/api/chat') return chat(input, signal);
  return performAction(req.url, input, req.headers['x-provider-key'], signal);
}

const server = http.createServer({requestTimeout:60000, headersTimeout:15000, maxHeaderSize:16384}, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' https: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'" + (production ? "; frame-ancestors 'none'" : ''));
  if (production) res.setHeader('Strict-Transport-Security','max-age=31536000');
  const json = (status, data) => {
    if (res.destroyed) return;
    res.writeHead(status, {'Content-Type':'application/json'});
    res.end(JSON.stringify(data));
  };
  let counted = false;
  const controller = new AbortController();
  res.on('close', () => controller.abort());
  try {
    if (req.method === 'GET' && req.url === '/healthz') return json(stopping ? 503 : 200, {status:stopping ? 'draining' : 'ok'});
    if (expected && !timingSafeEqual(digest(req.headers.authorization || ''), expected)) {
      res.setHeader('WWW-Authenticate', 'Basic realm="Agent Room", charset="UTF-8"');
      return json(401, {error:'Owner sign-in required.'});
    }
    if (req.method === 'GET' && assets.has(req.url)) {
      const [name, type] = assets.get(req.url);
      const body = await readFile(new URL(name, import.meta.url));
      res.writeHead(200, {'Content-Type':type+'; charset=utf-8'});
      return res.end(body);
    }
    if (req.method !== 'POST' || !costs.has(req.url)) throw new RequestError(404, 'Page unavailable.');
    if (req.headers['sec-fetch-site'] === 'cross-site' || (origin && req.headers.origin && req.headers.origin !== origin)) {
      throw new RequestError(403, 'Use the Agent Room origin for this request.');
    }
    if (Date.now() - windowStart >= 60000) { windowStart = Date.now(); requestsInWindow = 0; }
    if (active >= 8 || requestsInWindow >= 120) {
      res.setHeader('Retry-After','60');
      throw new RequestError(429,'Request limit reached. Retry in a minute.');
    }
    active++; counted = true; requestsInWindow++;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(600000)]);
    json(200, await dispatch(req, signal));
  } catch (e) {
    if (!req.complete) { res.setHeader('Connection','close'); req.resume(); }
    const status = e instanceof RequestError ? e.status : e instanceof SyntaxError ? 400 : 502;
    json(status,{error:e instanceof RequestError ? e.message : 'The request could not be completed. Check the input and retry.'});
  } finally { if (counted) active--; }
});
server.listen(port, host, () => console.info('Agent Room listening on '+server.address().address+':'+server.address().port));
function shutdown() {
  if (stopping) return;
  stopping = true;
  server.close();
  setTimeout(() => server.closeAllConnections(), 15000).unref();
}
process.on('SIGTERM',shutdown);
process.on('SIGINT',shutdown);
