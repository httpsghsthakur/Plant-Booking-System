const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { unzipSync } = require('fflate');

function prepare() {
  const archive = fs.readFileSync(path.join(__dirname, 'hostinger-business.zip'));
  const digest = createHash('sha256').update(archive).digest('hex');
  const root = path.join(__dirname, 'dist', digest);
  const marker = path.join(root, 'installed');
  if (!fs.existsSync(marker)) {
    const files = unzipSync(archive);
    for (const [name, bytes] of Object.entries(files)) {
      if (
        !/^(?:booking\.node|bridge\.cjs|server\.js|check\.js|package(?:-lock)?\.json|dist\/client\/[\w./-]+)$/.test(
          name,
        ) ||
        name.split('/').some((part) => part.startsWith('.'))
      )
        throw Error('Unexpected deployment file');
      const file = path.join(root, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, bytes);
    }
    fs.writeFileSync(marker, digest);
  }
  return root;
}
module.exports = prepare;
if (require.main === module) require(path.join(prepare(), 'check.js'));
