// Production entry point for the self-contained Hostinger Web App archive.
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const LIMIT = 15 * 1024 * 1024;
const skipped = new Set([
  'connection',
  'keep-alive',
  'proxy-connection',
  'upgrade',
  'transfer-encoding',
  'trailer',
  'x-kgn-peer',
]);
function fail(res, status, code) {
  if (res.headersSent) return res.destroy();
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify({ ok: false, error: { code, message: 'Request could not be completed.' } }));
}

function createServer(api) {
  let busy = 0;
  return http.createServer(async (req, res) => {
    if (!req.url.startsWith('/') || req.url.startsWith('//')) return fail(res, 400, 'INVALID_URL');
    if (busy >= 24) return fail(res, 503, 'BUSY');
    busy++;
    try {
      const chunks = [];
      let size = 0;
      if (Number(req.headers['content-length']) > LIMIT) return fail(res, 413, 'TOO_LARGE');
      for await (const chunk of req) {
        size += chunk.length;
        if (size > LIMIT) return fail(res, 413, 'TOO_LARGE');
        chunks.push(chunk);
      }
      const headers = [];
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        const name = req.rawHeaders[i].toLowerCase();
        if (!skipped.has(name)) headers.push(name, req.rawHeaders[i + 1]);
      }
      const reply = await api.handle(
        req.method,
        req.url,
        headers,
        req.socket.remoteAddress || '',
        Buffer.concat(chunks, size),
      );
      if (res.destroyed) return;
      for (let i = 0; i < reply.headers.length; i += 2) {
        const key = reply.headers[i];
        if (!skipped.has(key)) res.appendHeader(key, reply.headers[i + 1]);
      }
      res.statusCode = reply.status;
      res.end(reply.body);
    } catch {
      fail(res, 500, 'REQUEST_FAILED');
    } finally {
      busy--;
    }
  });
}

function configurePublicAuth(env) {
  const file = 'dist/client/index.html';
  const original = fs.readFileSync(file, 'utf8');
  let html = original.replace(/<meta name="kgn-supabase-(url|key)" content="[^"]*">/g, '');
  const url = (env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const key = (env.SUPABASE_ANON_KEY || '').trim();
  if (url || key) {
    let anonymous = false;
    if (/^[\w-]+\.[\w-]+\.[\w-]+$/.test(key)) {
      try {
        anonymous = JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString('utf8')).role === 'anon';
      } catch {
        /* An invalid token never goes in the public document. */
      }
    }
    if (
      !/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url) ||
      (!anonymous && !/^sb_publishable_[\w-]+$/.test(key))
    ) {
      throw Error('Use a Supabase project URL with its public anon or publishable key');
    }
    html = html.replace(
      '<head>',
      `<head><meta name="kgn-supabase-url" content="${url}"><meta name="kgn-supabase-key" content="${key}">`,
    );
  }
  if (html !== original) fs.writeFileSync(file, html);
}

async function start() {
  process.chdir(__dirname);
  process.env.NODE_ENV = 'production';
  process.env.TOKIO_WORKER_THREADS ||= '2';
  process.umask(0o077);
  const env = process.env;
  const app = new URL(env.APP_URL);
  if (app.protocol !== 'https:' || app.origin !== env.APP_URL.replace(/\/$/, ''))
    throw Error('APP_URL must be an HTTPS origin');
  if (!env.DATABASE_URL || !env.AUTH_SECRET || !/^(true|false)$/i.test(env.CUSTOMER_EMAIL_OTP_ENABLED || ''))
    throw Error('Set DATABASE_URL, AUTH_SECRET and CUSTOMER_EMAIL_OTP_ENABLED');
  if (!path.isAbsolute(env.PRIVATE_STORAGE_DIR || ''))
    throw Error('Set an absolute PRIVATE_STORAGE_DIR outside the website');
  fs.mkdirSync(env.PRIVATE_STORAGE_DIR, { recursive: true, mode: 0o700 });
  const dir = fs.realpathSync(env.PRIVATE_STORAGE_DIR);
  if (
    !path.relative(__dirname, dir).startsWith('..' + path.sep) ||
    dir.split(path.sep).includes('public_html')
  )
    throw Error('Use private storage outside the application and public_html');
  fs.accessSync(dir, fs.constants.W_OK | fs.constants.R_OK);
  for (const name of ['robots.txt', 'sitemap.xml']) {
    const file = path.join('dist', 'client', name);
    const original = fs.readFileSync(file, 'utf8');
    const updated = original.replace(/(Sitemap: |<loc>)https:\/\/[^/\s<]+\//g, '$1' + app.origin + '/');
    if (original !== updated) fs.writeFileSync(file, updated);
  }
  configurePublicAuth(env);
  const api = require('./booking.node');
  await api.initialize();
  const server = createServer(api);
  server.listen(env.PORT || 3000, () => console.log('Booking API ready on Node.js'));
}
module.exports = { createServer, start };
