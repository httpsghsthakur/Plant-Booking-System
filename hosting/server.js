const path = require('node:path');
const prepare = require('./prepare.cjs');
require(path.join(prepare(), 'server.js'));
