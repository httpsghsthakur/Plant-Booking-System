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
