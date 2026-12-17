const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const { createServer } = require('./server.cjs');

test('same-origin bridge preserves uploads, cookies and binary replies', async (t) => {
  const payload = Buffer.from([0, 255, 4, 42]);
  let captured;
  const server = createServer({
    handle: async (...args) => {
      captured = args;
      return {
        status: 201,
        headers: [
          'set-cookie',
          'a=1; HttpOnly',
          'set-cookie',
          'b=2; Secure',
          'content-type',
          'application/octet-stream',
        ],
        body: payload,
      };
    },
  });
  server.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port;
  const response = await fetch(url + '/api/v1/test?q=a%20b', {
    method: 'POST',
    body: payload,
    headers: { 'x-kgn-peer': 'fake', cookie: 'session=abc', origin: url },
  });
  assert.equal(response.status, 201);
  assert.deepEqual(response.headers.getSetCookie(), ['a=1; HttpOnly', 'b=2; Secure']);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), payload);
  assert.equal(captured[0], 'POST');
  assert.equal(captured[1], '/api/v1/test?q=a%20b');
  assert(!captured[2].includes('fake'));
  assert(captured[2].includes('session=abc'));
  assert(captured[2].includes(url));
  assert.equal(captured[3], '127.0.0.1');
  assert.deepEqual(captured[4], payload);
});
test('reject oversized uploads and hide internal errors', async (t) => {
  const server = createServer({
    handle: async () => {
      throw Error('private message');
    },
  });
  server.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port;
  const response = await fetch(url);
  assert.equal(response.status, 500);
  assert(!(await response.text()).includes('private message'));
  const req = http.request(url, { method: 'POST', headers: { 'content-length': '16000000' } });
  req.end();
  const [res] = await once(req, 'response');
  assert.equal(res.statusCode, 413);
  res.resume();
});

test('storage stays private and stable across Hostinger deployments', (t) => {
  const fs = require('node:fs');
  const path = require('node:path');
  const { privateStorage } = require('./server.cjs');
  const base = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'kgn-storage-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const domain = path.join(base, 'domains', 'booking.example.org');
  function location(version) {
    const dir = path.join(
      domain,
      'hbuilds',
      'versions',
      version,
      'nodejs',
      'hosting',
      'dist',
      'a'.repeat(64),
    );
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }
  const first = location('a'),
    second = location('b');
  const resolve = (value, app = first) => privateStorage(value, 'booking.example.org', app, base);
  const storage = resolve(undefined);
  assert.equal(storage, path.join(domain, '.kgnuts', 'private_storage'));
  assert.equal(resolve('   ', second), storage);
  assert.equal(resolve('./private_storage', second), storage);
  assert.equal(resolve('uploads'), path.join(domain, '.kgnuts', 'uploads'));
  assert.equal(resolve(path.join(base, 'existing')), path.join(base, 'existing'));
  if (process.platform !== 'win32') assert.equal(fs.statSync(storage).mode & 0o077, 0);
  for (const value of [
    '../escape',
    'public_html/proofs',
    path.join(domain, 'public_html', 'uploads'),
    path.join(first, 'files'),
    path.join(domain, 'hbuilds', 'proofs'),
  ]) {
    assert.throws(() => resolve(value), /PRIVATE_STORAGE_DIR/);
  }
  const web = path.join(domain, 'public_html');
  fs.mkdirSync(web);
  fs.symlinkSync(web, path.join(domain, '.kgnuts', 'redirect'), 'junction');
  assert.throws(() => resolve('redirect/child'), /PRIVATE_STORAGE_DIR/);
  assert(!fs.existsSync(path.join(web, 'child')));
  assert.equal(resolve(undefined, web), storage);
  const standalone = path.join(base, 'app');
  fs.mkdirSync(standalone);
  assert.equal(
    resolve(undefined, standalone),
    path.join(base, '.kgnuts', 'booking.example.org', 'private_storage'),
  );
});

const { initialize, configurationIssues } = require('./server.cjs');
test('configuration checks list invalid settings without printing values', () => {
  const env = {
    APP_URL: 'https://booking.example.org',
    DATABASE_URL: 'postgres://db/example',
    AUTH_SECRET: 'a'.repeat(40),
    CUSTOMER_EMAIL_OTP_ENABLED: 'true',
    OTP_HMAC_SECRET: 'b'.repeat(40),
  };
  assert.deepEqual(configurationIssues(env), []);
  const issues = configurationIssues({
    ...env,
    APP_URL: 'http://example.org',
    OTP_HMAC_SECRET: env.AUTH_SECRET,
    SUPABASE_URL: 'https://test.supabase.co',
    SUPABASE_ANON_KEY: 'sb_secret_never_print',
  });
  assert.equal(issues.length, 3);
  assert.doesNotMatch(issues.join(), /never_print|aaaa/);
});
test('listener keeps readiness closed until database reconnects', async (t) => {
  const state = { phase: 'starting' };
  let attempts = 0,
    retry,
    calls = 0;
  const api = {
    async initialize() {
      if (++attempts === 1)
        throw Object.assign(Error('Failed to connect to PostgreSQL'), { code: 'GenericFailure' });
    },
    async handle() {
      calls++;
      return { status: 200, headers: [], body: 'ready' };
    },
  };
  const server = createServer(api, state);
  server.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const get = (p) => fetch('http://127.0.0.1:' + server.address().port + p);
  assert.equal((await (await get('/api/v1/live')).json()).status, 'starting');
  await initialize(api, state, (fn, ms) => {
    retry = fn;
    assert.equal(ms, 5000);
  });
  assert.equal((await (await get('/api/v1/live')).json()).status, 'database_unavailable');
  assert.equal((await get('/api/v1/ready')).status, 503);
  assert.equal(calls, 0);
  await retry();
  assert.equal(await (await get('/api/v1/ready')).text(), 'ready');
  assert.equal(calls, 1);
});

test('managed listener answers liveness during cold start and dispatches only safe reads after readiness', async (t) => {
  const { bindListener } = require('./server.cjs');
  let release;
  const state = {
    phase: 'starting',
    warmup: new Promise((resolve) => {
      release = resolve;
    }),
  };
  const calls = [];
  const server = createServer(
    {
      async handle(method, url) {
        calls.push(method);
        return { status: 200, headers: [], body: 'welcome' };
      },
    },
    state,
  );
  const listen = server.listen.bind(server);
  server.listen = (port, cb) => listen(port, '127.0.0.1', cb);
  await bindListener(server, 0);
  t.after(() => server.close());
  const url = 'http://127.0.0.1:' + server.address().port;
  const arrived = once(server, 'request');
  const home = fetch(url);
  await arrived;
  assert.equal((await (await fetch(url + '/api/v1/live')).json()).status, 'starting');
  assert.equal((await fetch(url + '/api/v1/bookings', { method: 'POST', body: 'test' })).status, 503);
  assert.deepEqual(calls, []);
  state.phase = 'ready';
  release();
  assert.equal(await (await home).text(), 'welcome');
  assert.deepEqual(calls, ['GET']);
});
