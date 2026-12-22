#!/usr/bin/env node
/**
 * Tiny zero-dependency static server for the built dist/ folder.
 * - HTTP for localhost kiosk (camera is allowed on http://localhost).
 * - HTTPS (self-signed) for LAN access, where browsers require a secure context.
 */
import http from 'node:http';
import https from 'node:https';
import { createReadStream } from 'node:fs';
import { stat, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distDir = path.join(rootDir, 'dist');
const RKNN_HOST = '127.0.0.1';
const RKNN_PORT = Number(process.env.RKNN_PORT || 8765);
const rknnAgent = new http.Agent({ keepAlive: true, maxSockets: 4, noDelay: true });

function parseArgs(argv) {
  const out = { host: '127.0.0.1', port: 4173, https: false, cert: '', key: '' };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--host') out.host = argv[++i];
    else if (a === '--port') out.port = Number(argv[++i]);
    else if (a === '--https') out.https = true;
    else if (a === '--cert') out.cert = argv[++i];
    else if (a === '--key') out.key = argv[++i];
  }
  return out;
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.data': 'application/octet-stream',
  '.binarypb': 'application/octet-stream',
  '.tflite': 'application/octet-stream',
  '.task': 'application/octet-stream',
  '.hdr': 'application/octet-stream',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function sendError(res, code, message) {
  res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(message);
}

async function resolveFile(urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath.split('?')[0]);
  } catch {
    return null;
  }
  if (decoded.endsWith('/')) decoded += 'index.html';
  const candidate = path.resolve(distDir, `.${decoded}`);
  // Block path traversal outside dist/.
  if (candidate !== distDir && !candidate.startsWith(distDir + path.sep)) return null;
  try {
    const s = await stat(candidate);
    if (s.isFile()) return candidate;
    if (s.isDirectory()) {
      const idx = path.join(candidate, 'index.html');
      const si = await stat(idx);
      if (si.isFile()) return idx;
    }
  } catch {
    // fall through
  }
  // SPA fallback for extension-less routes.
  if (!path.extname(decoded)) return path.join(distDir, 'index.html');
  return null;
}

const opts = parseArgs(process.argv);
if (!Number.isFinite(opts.port) || opts.port <= 0) {
  console.error('Invalid --port');
  process.exit(1);
}
try {
  await stat(path.join(distDir, 'index.html'));
} catch {
  console.error(`dist/index.html not found. Run "npm run build" first (${distDir}).`);
  process.exit(1);
}

const handler = async (req, res) => {
  let pathname = '/';
  let search = '';
  try {
    const parsed = new URL(req.url, 'http://localhost');
    pathname = parsed.pathname;
    search = parsed.search;
  } catch {
    sendError(res, 400, 'Bad request');
    return;
  }
  // Same-origin proxy to the native RKNN NPU helper (localhost only).
  if (pathname === '/rknn' || pathname.startsWith('/rknn/')) {
    const targetPath = (pathname.slice('/rknn'.length) || '/') + search;
    const headers = { ...req.headers, host: `${RKNN_HOST}:${RKNN_PORT}` };
    delete headers['accept-encoding'];
    const preq = http.request(
      { host: RKNN_HOST, port: RKNN_PORT, path: targetPath, method: req.method, headers, agent: rknnAgent },
      (pres) => {
        res.writeHead(pres.statusCode || 502, {
          ...pres.headers,
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'no-store',
        });
        pres.pipe(res);
      },
    );
    preq.on('error', (err) => {
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
      }
      res.end(JSON.stringify({ ok: false, error: `RKNN service unavailable: ${err.message}` }));
    });
    req.pipe(preq);
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' });
    res.end();
    return;
  }
  if (pathname === '/__health') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('ok');
    return;
  }
  const file = await resolveFile(pathname);
  if (!file) {
    sendError(res, 404, 'Not found');
    return;
  }
  try {
    const s = await stat(file);
    const ext = path.extname(file).toLowerCase();
    const isHtml = ext === '.html';
    const hashed = file.includes(`${path.sep}assets${path.sep}`);
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': s.size,
      'Cache-Control': isHtml ? 'no-cache' : hashed ? 'public, max-age=31536000, immutable' : 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    createReadStream(file).pipe(res);
  } catch {
    sendError(res, 404, 'Not found');
  }
};

let server;
try {
  if (opts.https) {
    if (!opts.cert || !opts.key) throw new Error('--https requires --cert and --key');
    const [cert, key] = await Promise.all([readFile(opts.cert), readFile(opts.key)]);
    server = https.createServer({ cert, key }, handler);
  } else {
    server = http.createServer(handler);
  }
  server.on('error', (err) => {
    console.error(`[serve] ${err.code || 'ERROR'}: ${err.message}`);
    process.exit(1);
  });
  // Disable Nagle on browser<->proxy sockets too (avoids 40 ms delayed-ACK stalls).
  server.on('connection', (socket) => socket.setNoDelay(true));
  server.on('secureConnection', (socket) => socket.setNoDelay(true));
  server.listen(opts.port, opts.host, () => {
    const scheme = opts.https ? 'https' : 'http';
    console.log(`[serve] ${scheme}://${opts.host}:${opts.port}/ -> ${distDir}`);
  });
} catch (err) {
  console.error(`[serve] ${err.message}`);
  process.exit(1);
}

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => server.close(() => process.exit(0)));
}
