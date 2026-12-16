import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { zipSync, strToU8 } from 'fflate';

const binary = readFileSync(process.argv[2] ?? 'hosting/native/target/release/libkgnuts_node.so');
if (
  binary.readUInt32BE(0) !== 0x7f454c46 ||
  binary.readUInt16LE(18) !== 62 ||
  binary.readUInt16LE(16) !== 3 ||
  !binary.includes('napi_register_module_v1')
) {
  throw Error('Expected a Linux x86-64 Node-API shared library');
}
const pkg = {
  name: 'kgnuts-hostinger',
  version: '1.0.0',
  private: true,
  main: 'server.js',
  engines: { node: '22.x || 24.x' },
  scripts: { start: 'node server.js', build: 'node check.js' },
};
const files = {
  'package.json': strToU8(JSON.stringify(pkg, null, 2)),
  'package-lock.json': strToU8(
    JSON.stringify({
      name: pkg.name,
      version: pkg.version,
      lockfileVersion: 3,
      requires: true,
      packages: { '': { name: pkg.name, version: pkg.version, engines: pkg.engines } },
    }),
  ),
  'server.js': strToU8(
    "require('./bridge.cjs').start().catch(error => { console.error('Booking startup failed:',error.code || error.message); process.exit(1); });\n",
  ),
  'bridge.cjs': readFileSync('hosting/server.cjs'),
  'check.js': strToU8(
    "const api=require('./booking.node'); if(typeof api.handle!=='function'||typeof api.initialize!=='function') throw Error('Node-API binding unavailable'); console.log('Booking module loaded');\n",
  ),
  'booking.node': binary,
};
function addAssets(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const name = dir + '/' + entry.name;
    if (entry.name.startsWith('.') || entry.isSymbolicLink()) throw Error('Unexpected file ' + name);
    if (entry.isDirectory()) addAssets(name);
    else {
      if (!/\.(?:html|js|css|svg|png|webp|woff2?|webmanifest|xml|txt|csv|ico|jpg|jpeg|json)$/i.test(name))
        throw Error('Review asset ' + name);
      files[name] = readFileSync(join(dir, entry.name));
    }
  }
}
addAssets('dist/client');
if (!files['dist/client/index.html']) throw Error('Build the web client first');
const archive = zipSync(files, { level: 6 });
writeFileSync('dist/hostinger-business.zip', archive);
writeFileSync('hosting/hostinger-business.zip', archive);
console.log('dist/hostinger-business.zip', archive.byteLength, 'bytes');
