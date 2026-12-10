const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { spawn, execSync } = require('child_process');
const { EXTENSION_DIR } = require('./paths');

function findChromeExecutable() {
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    path.join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'Application', 'chrome.exe')
  ];
  return candidates.find((p) => p && fs.existsSync(p)) || null;
}

function isProfileChromeRunning(profileDir) {
  try {
    const escaped = profileDir.replace(/\\/g, '\\\\').replace(/'/g, "''");
    const out = execSync(
      `powershell -NoProfile -Command "(Get-CimInstance Win32_Process -Filter \\"Name = 'chrome.exe'\\" | Where-Object { $_.CommandLine -like '*${escaped}*' -and $_.CommandLine -notmatch '--type=' }).Count"`,
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
    ).trim();
    return parseInt(out, 10) > 0;
  } catch (_) {
    return false;
  }
}

function stopProfileChrome(profileDir) {
  try {
    const escaped = profileDir.replace(/\\/g, '\\\\').replace(/'/g, "''");
    execSync(
      `powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \\"Name = 'chrome.exe'\\" | Where-Object { $_.CommandLine -like '*${escaped}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"`,
      { stdio: 'ignore' }
    );
  } catch (_) {}
}

function isExtensionInstalledInProfile(profileDir) {
  const normExt = EXTENSION_DIR.toLowerCase().replace(/\\/g, '/');
  for (const fname of ['Secure Preferences', 'Preferences']) {
    const prefFile = path.join(profileDir, 'Default', fname);
    try {
      if (!fs.existsSync(prefFile)) continue;
      const raw = fs.readFileSync(prefFile, 'utf8').toLowerCase().replace(/\\\\/g, '/').replace(/\\/g, '/');
      if (raw.includes(normExt) || raw.includes('neon web bridge agent')) {
        return true;
      }
    } catch (_) {}
  }
  return false;
}

async function runExtensionAttempt({
  activeProfile,
  targetUrl,
  jobPayload,
  timeoutSec = 600,
  handshakeTimeoutMs = 20000
}) {
  const chromeExe = findChromeExecutable();
  if (!chromeExe) {
    const err = new Error('E_BRIDGE_EXT_NO_CHROME: Google Chrome executable not found!');
    err.code = 'E_BRIDGE_EXT';
    throw err;
  }

  const profileDir = activeProfile.profileDir;
  fs.mkdirSync(profileDir, { recursive: true });
  const wasAlreadyOpen = isProfileChromeRunning(profileDir);
  if (!wasAlreadyOpen && fs.existsSync(path.join(profileDir, 'SingletonLock'))) {
    try { fs.unlinkSync(path.join(profileDir, 'SingletonLock')); } catch (_) {}
  }

  const jobId = crypto.randomBytes(6).toString('hex');

  return await new Promise((resolve, reject) => {
    let settled = false;
    let handshakeDone = false;
    let proc = null;
    let handshakeTimer = null;
    let hardTimer = null;

    const cleanup = (killBrowser = false) => {
      if (handshakeTimer) clearTimeout(handshakeTimer);
      if (hardTimer) clearTimeout(hardTimer);
      try { server.close(); } catch (_) {}
      if (killBrowser && !wasAlreadyOpen) {
        stopProfileChrome(profileDir);
        if (proc) {
          try { proc.kill('SIGTERM'); } catch (_) {}
        }
      }
    };

    const fail = (err, killBrowser = true) => {
      if (settled) return;
      settled = true;
      cleanup(killBrowser);
      reject(err);
    };

    const succeed = (data) => {
      if (settled) return;
      settled = true;
      cleanup(!wasAlreadyOpen);
      resolve(data);
    };

    const server = http.createServer((req, res) => {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Headers', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Private-Network', 'true');
      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        return res.end();
      }

      const urlPath = (req.url || '').split('?')[0];
      if (req.method === 'GET' && urlPath === `/job/${jobId}`) {
        handshakeDone = true;
        if (handshakeTimer) clearTimeout(handshakeTimer);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(jobPayload));
      }

      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        let parsed = {};
        try { parsed = JSON.parse(body || '{}'); } catch (_) {}
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"ok":true}');

        if (urlPath === `/progress/${jobId}`) {
          if (parsed.event === 'MODE_LOCKED') {
            console.log(`[ExtensionTransport] Locked mode: ${parsed.modeText}`);
          } else if (parsed.event === 'PROMPT_PASTED') {
            console.log(`[ExtensionTransport] Pasted prompt (${parsed.len} chars, chipMCP=${parsed.chipAttached}, prevMsgs=${parsed.initMsgCount}).`);
          } else if (parsed.event === 'MCP_ALLOW') {
            console.log(`[+${parsed.elapsed}s] Auto-allowed MCP permission prompt.`);
          } else if (parsed.event === 'QUOTA_OR_DOWNGRADE') {
            console.warn(`[ExtensionTransport] QUOTA / SILENT DOWNGRADE (+${parsed.elapsed}s): ${parsed.reason}`);
          } else if (parsed.event === 'TICK') {
            console.log(`[+${parsed.elapsed}s] Generating=${parsed.isGenerating} | Msgs=${parsed.msgCount} (New=${parsed.hasNewResponse}) | Chars=${parsed.msgLen}`);
          }
          return;
        }

        if (urlPath === `/result/${jobId}`) {
          if (parsed.success) {
            succeed(parsed);
          } else {
            const err = new Error(parsed.error || 'E_BRIDGE_EXT_FAILED');
            err.code = parsed.errorCode || 'E_BRIDGE_EXT';
            fail(err, true);
          }
        }
      });
    });

    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      const base = targetUrl.split('#')[0];
      const launchUrl = `${base}#neon_job=${jobId}&neon_port=${port}`;

      console.log(`[ExtensionTransport] Launching clean Chrome (0% CDP) Profile ${activeProfile.index} (${activeProfile.name})...`);
      proc = spawn(chromeExe, [
        `--user-data-dir=${profileDir}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--window-size=1440,900',
        launchUrl
      ], { detached: false, stdio: 'ignore' });

      proc.on('error', (e) => {
        const err = new Error(`Failed to launch Chrome: ${e.message}`);
        err.code = 'E_BRIDGE_EXT';
        fail(err, true);
      });

      handshakeTimer = setTimeout(() => {
        if (!handshakeDone) {
          const err = new Error(
            `E_BRIDGE_EXT_HANDSHAKE_TIMEOUT: "Neon Web Bridge Agent" extension did not respond on Profile ${activeProfile.index}. Load unpacked "${EXTENSION_DIR}" in chrome://extensions first.`
          );
          err.code = 'E_BRIDGE_EXT_NOT_INSTALLED';
          fail(err, true);
        }
      }, handshakeTimeoutMs);

      const hardTimeoutMs = Math.max((timeoutSec || 600) * 1000, 900 * 1000) + 45000;
      hardTimer = setTimeout(() => {
        const err = new Error(`E_BRIDGE_EXT_TIMEOUT: Response wait exceeded ${Math.round(hardTimeoutMs / 1000)}s.`);
        err.code = 'E_BRIDGE_TIMEOUT';
        fail(err, true);
      }, hardTimeoutMs);
    });
  });
}

module.exports = {
  EXTENSION_DIR,
  findChromeExecutable,
  isExtensionInstalledInProfile,
  runExtensionAttempt
};
