const path = require('path');

const BRIDGE_ROOT = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(BRIDGE_ROOT, '..');
const DATA_ROOT = process.env.NEON_BRIDGE_HOME
  ? path.resolve(process.env.NEON_BRIDGE_HOME)
  : path.join(REPO_ROOT, 'runtime_data');
const EXTENSION_DIR = path.join(REPO_ROOT, 'extension');

module.exports = {
  BRIDGE_ROOT,
  REPO_ROOT,
  DATA_ROOT,
  EXTENSION_DIR
};
