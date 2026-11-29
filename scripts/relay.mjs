import http from 'node:http';
import { classify, providers } from '../runtime/providers.js';

import { maxImageChars, validVisualImage } from '../runtime/visual.js';

const port = 43114;
const host = '127.0.0.1';
const extensionOrigin = 'chrome-extension://pbplfgeipehjmckjapbcglomkbndjojc';

function keyFor(provider) {
  return provider === 'openai' ? process.env.OPENAI_API_KEY : process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
}

async function payload(req) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > maxImageChars + 8192) throw new Error('body too long');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function validEvidence(data) {
  const e = data?.evidence;
  const c = e?.sessionContext;
  const validContext = c === undefined || (c && Object.keys(c).every(key => ['activeMinutes','recentChecks'].includes(key)) &&
    Number.isSafeInteger(c.activeMinutes) && c.activeMinutes >= 0 && Array.isArray(c.recentChecks) && c.recentChecks.length <= 4 &&
    c.recentChecks.every(status => ['focused','distracted','uncertain'].includes(status)));
  return providers.includes(data?.provider) && e && (data.image === undefined || validVisualImage(data.image)) &&
    validContext && Object.keys(e).every(key => ['task', 'title', 'hostname', 'sessionContext'].includes(key)) &&
    typeof e.task === 'string' && e.task.trim() && e.task.length <= 500 &&
    typeof e.title === 'string' && e.title.length <= 240 &&
    typeof e.hostname === 'string' && e.hostname.length > 0 && e.hostname.length <= 253;
}

const server = http.createServer(async (req, res) => {
  function reply(status, body = {}) {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.end(status === 204 ? '' : JSON.stringify(body));
  }
  // Prevent a webpage from spending the user's key via cross-origin requests or DNS rebinding.
  if (req.headers.host !== host + ':' + port || req.headers.origin !== extensionOrigin) return reply(403);
  res.setHeader('Access-Control-Allow-Origin', extensionOrigin);
  res.setHeader('Vary', 'Origin');
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-FocusGPT');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    return reply(204);
  }
  if (req.method !== 'POST' || req.headers['x-focusgpt'] !== '1' ||
      req.headers['content-type']?.split(';')[0].trim() !== 'application/json') return reply(403);
  let data;
  try { data = await payload(req); } catch { return reply(400); }
  if (req.url === '/connection') return reply(200, { connected: providers.includes(data?.provider) && Boolean(keyFor(data.provider)) });
  if (req.url !== '/check') return reply(404);
  if (!validEvidence(data)) return reply(400);
  const key = keyFor(data.provider);
  if (!key) return reply(503, { error: 'Missing provider key.' });
  const controller = new AbortController();
  res.on('close', () => controller.abort());
  try {
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]);
    const status = await classify(data.provider, key, data.evidence, signal, fetch, data.image);
    return reply(200, { status });
  } catch (error) { return reply(502, { error: error.message, status: error.status }); }
});

server.requestTimeout = 15_000;
server.headersTimeout = 10_000;
server.on('error', err => {
  console.error(err.code === 'EADDRINUSE' ? 'FocusGPT relay port 43114 is already in use.' : 'FocusGPT could not start the local relay.');
  process.exitCode = 1;
});
server.listen(port, host, () => console.log('FocusGPT local relay is listening at http://127.0.0.1:43114.'));
