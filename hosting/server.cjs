// Production entry point for the self-contained Hostinger Web App archive.
'use strict';
const http = require('http');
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

const build = require('node:crypto')
  .createHash('sha256')
  .update(fs.readFileSync(__filename))
  .digest('hex')
  .slice(0, 12);
function createServer(api, state = { phase: 'ready' }) {
  let busy = 0;
  return http.createServer(async (req, res) => {
    const startedAt = Date.now();
    const safePath = (req.url || '/').split('?')[0];
    if (state.reportFirstRequest) {
      state.reportFirstRequest = false;
      console.log('First request reached booking listener, phase', state.phase);
    }
    res.on('finish', () => {
      if (state.logRequests) {
        console.log('req', req.method, safePath, res.statusCode, `${Date.now() - startedAt}ms`);
      }
    });
    if (!req.url.startsWith('/') || req.url.startsWith('//')) return fail(res, 400, 'INVALID_URL');
    if (safePath === '/api/v1/live' && ['GET', 'HEAD'].includes(req.method)) {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify({ service: 'kgnuts', build, status: state.phase }));
    }
    // Share one bounded cold-start window. Never queue writes for later replay.
    if (state.phase === 'starting' && state.warmup && ['GET', 'HEAD'].includes(req.method) && busy < 24) {
      busy++;
      try {
        await state.warmup;
      } finally {
        busy--;
      }
      if (res.destroyed) return;
    }
    if (state.phase !== 'ready') {
      res.setHeader('Retry-After', '10');
      if (req.method === 'GET' && !req.url.startsWith('/api/') && req.headers.accept?.includes('text/html')) {
        res.writeHead(503, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        const refresh = ['starting', 'database_unavailable'].includes(state.phase)
          ? '<meta http-equiv="refresh" content="10">'
          : '';
        return res.end(
          `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${refresh}<title>Kishtwar Gold Nuts LLP</title><main><h1>Kishtwar Gold Nuts LLP</h1><p>Booking is temporarily unavailable. Please try again shortly.</p><p lang="hi">बुकिंग फिलहाल उपलब्ध नहीं है। कृपया थोड़ी देर बाद फिर कोशिश करें।</p></main></html>`,
        );
      }
      return fail(
        res,
        503,
        state.phase === 'configuration_required' ? 'AWAITING_CONFIGURATION' : 'SERVICE_UNAVAILABLE',
      );
    }
    if (busy >= 24) return fail(res, 503, 'BUSY');
    busy++;
    try {
      const chunks = [];
      let size = 0;
      if (Number(req.headers['content-length']) > LIMIT) return fail(res, 413, 'TOO_LARGE');
      // Bodyless requests can be dispatched immediately even if the proxy
      // keeps the incoming stream open. Still enforce limits on framed bodies.
      if (req.headers['transfer-encoding'] || Number(req.headers['content-length']) > 0)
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
  html = html.replace('<head>', '<head>' + publicAuthTags(env));
  if (html !== original) fs.writeFileSync(file, html);
}

function privateStorage(setting, hostname, appDir = __dirname, home = require('node:os').homedir()) {
  const app = fs.realpathSync(appDir);
  const parts = app.split(path.sep);
  const domains = parts.lastIndexOf('domains');
  const hosted = domains >= 0 && ['hbuilds', 'nodejs', 'public_html'].includes(parts[domains + 2]);
  const domain = hosted ? parts.slice(0, domains + 2).join(path.sep) : null;
  const value = setting?.trim() || 'private_storage';
  const absolute = path.isAbsolute(value);
  const invalid = () => {
    throw Error('Use a private PRIVATE_STORAGE_DIR outside public_html, hbuilds and the app');
  };
  if (!absolute && (!/^[\w./-]+$/.test(value) || value.split('/').includes('..'))) invalid();
  if (
    !absolute &&
    !domain &&
    (!path.isAbsolute(home) ||
      home === path.parse(home).root ||
      !/^[\w.-]+$/.test(hostname) ||
      ['.', '..'].includes(hostname))
  )
    invalid();

  // Hostinger replaces the entire build tree. Keep one stable root per site.
  const base = domain ? path.join(domain, '.kgnuts') : path.join(home, '.kgnuts', hostname);
  const dir = absolute ? path.normalize(value) : path.resolve(base, value);
  const inside = (root, file) => {
    const rel = path.relative(root, file);
    return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep);
  };
  const dist = parts.lastIndexOf('dist');
  const deployment =
    dist > 0 && /^[a-f0-9]{64}$/.test(parts[dist + 1]) ? parts.slice(0, dist).join(path.sep) : app;
  if (
    inside(deployment, dir) ||
    inside(dir, app) ||
    dir.split(path.sep).some((p) => /^(public_html|hbuilds|nodejs|wwwroot)$/i.test(p))
  )
    invalid();
  // Avoid following a link into a public directory, even before creating a missing child.
  let parent = dir;
  while (!fs.existsSync(parent)) {
    const next = path.dirname(parent);
    if (next === parent) invalid();
    parent = next;
  }
  if (path.relative(fs.realpathSync(parent), parent) !== '') invalid();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (path.relative(fs.realpathSync(dir), dir) !== '' || !fs.statSync(dir).isDirectory()) invalid();
  fs.accessSync(dir, fs.constants.R_OK | fs.constants.W_OK | fs.constants.X_OK);
  return dir;
}

function publicAuthTags(env) {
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
    return `<meta name="kgn-supabase-url" content="${url}"><meta name="kgn-supabase-key" content="${key}">`;
  }
  return '';
}
function configurationIssues(env) {
  const issues = [];
  if (
    !URL.canParse(env.APP_URL) ||
    new URL(env.APP_URL).protocol !== 'https:' ||
    new URL(env.APP_URL).origin !== env.APP_URL.replace(/\/$/, '')
  )
    issues.push('APP_URL (HTTPS origin)');
  if (!/^postgres(ql)?:\/\//i.test(env.DATABASE_URL || '')) issues.push('DATABASE_URL (PostgreSQL URI)');
  const weak = (value) =>
    Buffer.byteLength(value?.trim() || '') < 32 || /dev-only|^replace-with-/.test(value);
  if (weak(env.AUTH_SECRET)) issues.push('AUTH_SECRET (32+ bytes)');
  const otp = env.CUSTOMER_EMAIL_OTP_ENABLED?.trim() || '';
  if (!/^(true|false|1|0)$/i.test(otp)) issues.push('CUSTOMER_EMAIL_OTP_ENABLED (true or false)');
  if (
    /^(true|1)$/i.test(otp) &&
    (weak(env.OTP_HMAC_SECRET) ||
      [env.AUTH_SECRET, env.SMTP_PASSWORD, env.SMTP_PASS].includes(env.OTP_HMAC_SECRET))
  )
    issues.push('OTP_HMAC_SECRET (independent 32+ bytes)');
  if (!/^\d+$/.test(env.TRUSTED_PROXY_HOPS ?? '0')) issues.push('TRUSTED_PROXY_HOPS');
  try {
    publicAuthTags(env);
  } catch {
    issues.push('SUPABASE_URL and SUPABASE_ANON_KEY (public key only)');
  }
  return issues;
}

async function initialize(api, state, retry = (fn, ms) => setTimeout(fn, ms).unref(), attempt = 0) {
  try {
    await api.initialize();
    state.phase = 'ready';
    console.log('Booking API ready on Node.js');
  } catch (error) {
    if (error.message === 'Failed to connect to PostgreSQL') {
      state.phase = 'database_unavailable';
      const seconds = [5, 15, 30, 60][Math.min(attempt, 3)];
      console.error(
        'PostgreSQL unavailable. Check DATABASE_URL and database access. For Supabase IPv4 use the session pooler on port 5432. Retrying in',
        seconds,
        'seconds',
      );
      retry(() => initialize(api, state, retry, attempt + 1), seconds * 1000);
      return;
    }
    state.phase =
      error.message === 'Failed to initialize database schema'
        ? 'schema_unavailable'
        : 'configuration_required';
    console.error(
      state.phase === 'schema_unavailable'
        ? 'Database schema initialization failed. Check database permissions and PostgreSQL logs.'
        : error.message === 'Invalid DATABASE_URL'
          ? 'Invalid DATABASE_URL'
          : 'Check database and authentication settings',
    );
  }
}

function bindListener(server, port) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });
}

async function start() {
  process.env.NODE_ENV = 'production';
  process.env.TOKIO_WORKER_THREADS ||= '2';

  const env = process.env;
  const state = { phase: 'starting', reportFirstRequest: true, logRequests: true };
  let api;
  const server = createServer({ handle: (...args) => api.handle(...args) }, state);
  // The managed host can replace listen() with a Unix socket. Bind with
  // its original directory and permissions before isolating application files.
  await bindListener(server, env.PORT || 3000);
  console.log(
    'Booking web listener started, build',
    build,
    typeof server.address() === 'string' ? 'socket' : 'tcp',
  );
  process.umask(0o077);
  process.chdir(__dirname);
  if (!env.DATABASE_URL && env.SUPABASE_DB_URL) env.DATABASE_URL = env.SUPABASE_DB_URL;
  if (!env.SUPABASE_ANON_KEY && env.SUPABASE_PUBLISHABLE_KEY)
    env.SUPABASE_ANON_KEY = env.SUPABASE_PUBLISHABLE_KEY;
  const issues = configurationIssues(env);
  if (issues.length) {
    state.phase = 'configuration_required';
    console.error('Check Hostinger environment variables:', issues.join(', '));
    return;
  }
  const app = new URL(env.APP_URL);
  try {
    env.PRIVATE_STORAGE_DIR = privateStorage(env.PRIVATE_STORAGE_DIR, app.hostname);
  } catch {
    state.phase = 'storage_unavailable';
    console.error(
      'Check PRIVATE_STORAGE_DIR permissions. Leave blank for automatic private storage outside the website.',
    );
    return;
  }
  try {
    for (const name of ['robots.txt', 'sitemap.xml']) {
      const file = path.join('dist', 'client', name);
      const original = fs.readFileSync(file, 'utf8');
      const updated = original.replace(/(Sitemap: |<loc>)https:\/\/[^/\s<]+\//g, '$1' + app.origin + '/');
      if (original !== updated) fs.writeFileSync(file, updated);
    }
    configurePublicAuth(env);
  } catch {
    state.phase = 'assets_unavailable';
    console.error('Check permissions on the extracted client files');
    return;
  }
  try {
    api = require('./booking.node');
  } catch {
    state.phase = 'module_unavailable';
    console.error('Cannot load booking.node. Check the Linux x64 package and Node.js runtime.');
    return;
  }
  const initializing = initialize(api, state);
  let timer;
  const deadline = new Promise((resolve) => {
    timer = setTimeout(resolve, 8000);
  });
  state.warmup = Promise.race([initializing, deadline]).finally(() => clearTimeout(timer));
  await initializing;
}
module.exports = { bindListener, createServer, start, privateStorage, configurationIssues, initialize };
