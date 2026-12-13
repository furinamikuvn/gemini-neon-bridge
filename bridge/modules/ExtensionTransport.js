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

function encodePsCommand(script) {
  return Buffer.from(script, 'utf16le').toString('base64');
}

function isProfileChromeRunning(profileDir) {
  if (process.platform !== 'win32') return false;
  try {
    const safeDir = profileDir.replace(/'/g, "''");
    const psScript = `
$dir = '${safeDir}'
(Get-CimInstance Win32_Process -Filter "Name = 'chrome.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -and $_.CommandLine.IndexOf($dir, [StringComparison]::OrdinalIgnoreCase) -ge 0 -and $_.CommandLine -notmatch '--type=' }).Count
`;
    const out = execSync(`powershell -NoProfile -WindowStyle Hidden -EncodedCommand ${encodePsCommand(psScript)}`, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true
    }).trim();
    return parseInt(out, 10) > 0;
  } catch (_) {
    return false;
  }
}

function stopProfileChrome(profileDir) {
  if (process.platform !== 'win32') return;
  try {
    const safeDir = profileDir.replace(/'/g, "''");
    const psScript = `
$dir = '${safeDir}'
$procs = Get-CimInstance Win32_Process -Filter "Name = 'chrome.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -and $_.CommandLine.IndexOf($dir, [StringComparison]::OrdinalIgnoreCase) -ge 0 }
foreach ($p in $procs) {
  $gp = Get-Process -Id $p.ProcessId -ErrorAction SilentlyContinue
  if ($gp -and $gp.MainWindowHandle -ne [IntPtr]::Zero) {
    $gp.CloseMainWindow() | Out-Null
  }
}
Start-Sleep -Milliseconds 1200
$rem = Get-CimInstance Win32_Process -Filter "Name = 'chrome.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -and $_.CommandLine.IndexOf($dir, [StringComparison]::OrdinalIgnoreCase) -ge 0 }
foreach ($p in $rem) {
  Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
}
`;
    execSync(`powershell -NoProfile -WindowStyle Hidden -EncodedCommand ${encodePsCommand(psScript)}`, {
      stdio: 'ignore',
      windowsHide: true
    });
  } catch (_) {}
}

function clearCrashState(profileDir) {
  const prefPath = path.join(profileDir, 'Default', 'Preferences');
  try {
    if (!fs.existsSync(prefPath)) return;
    const raw = fs.readFileSync(prefPath, 'utf8');
    const fixed = raw
      .replace(/"exit_type"\s*:\s*"Crashed"/g, '"exit_type":"Normal"')
      .replace(/"exited_cleanly"\s*:\s*false/g, '"exited_cleanly":true');
    if (fixed !== raw) {
      fs.writeFileSync(prefPath, fixed, 'utf8');
    }
  } catch (_) {}
}

function startWindowHider() {
  if (process.platform !== 'win32') return null;
  try {
    const psScript = `
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
namespace NeonBridge {
  public static class Win32Hide {
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
    [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr hWnd, int nIndex);
    [DllImport("user32.dll")] public static extern int SetWindowLong(IntPtr hWnd, int nIndex, int dwNewLong);
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
    public static bool HideByPid(uint targetPid) {
      bool hidAny = false;
      EnumWindows((hWnd, lParam) => {
        uint pid = 0;
        GetWindowThreadProcessId(hWnd, out pid);
        if (pid == targetPid && IsWindowVisible(hWnd)) {
          RECT r;
          if (GetWindowRect(hWnd, out r) && r.Left > -2000) {
            int ex = GetWindowLong(hWnd, -20);
            SetWindowLong(hWnd, -20, (ex | 0x00000080) & ~0x00040000);
            SetWindowPos(hWnd, (IntPtr)1, -3200, -3200, 1440, 900, 0x0010);
            hidAny = true;
          }
        }
        return true;
      }, IntPtr.Zero);
      return hidAny;
    }
  }
}
'@ -ErrorAction SilentlyContinue
[Console]::Out.WriteLine('READY')
[Console]::Out.Flush()
$pidLine = [Console]::In.ReadLine()
if (-not $pidLine) { exit 0 }
$targetPid = [uint32]$pidLine.Trim()
for ($i = 0; $i -lt 20000; $i++) {
  [NeonBridge.Win32Hide]::HideByPid($targetPid) | Out-Null
  if (($i % 40) -eq 39) {
    if (-not (Get-Process -Id $targetPid -ErrorAction SilentlyContinue)) { exit 0 }
  }
  Start-Sleep -Milliseconds 15
}
`;
    const ps = spawn('powershell', ['-NoProfile', '-WindowStyle', 'Hidden', '-EncodedCommand', encodePsCommand(psScript)], {
      detached: false,
      stdio: ['pipe', 'pipe', 'ignore'],
      windowsHide: true
    });
    const readyPromise = new Promise((res) => {
      let buf = '';
      const timer = setTimeout(() => res(false), 3000);
      ps.stdout.on('data', (d) => {
        buf += d.toString();
        if (buf.includes('READY')) {
          clearTimeout(timer);
          res(true);
        }
      });
      ps.on('error', () => { clearTimeout(timer); res(false); });
      ps.on('exit', () => { clearTimeout(timer); res(false); });
    });
    return { ps, readyPromise };
  } catch (_) {
    return null;
  }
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
    let hideProc = null;
    let handshakeTimer = null;
    let hardTimer = null;

    const cleanup = (killBrowser = false) => {
      if (handshakeTimer) clearTimeout(handshakeTimer);
      if (hardTimer) clearTimeout(hardTimer);
      if (hideProc) {
        try { hideProc.kill(); } catch (_) {}
      }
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

    server.listen(0, '127.0.0.1', async () => {
      const { port } = server.address();
      const base = targetUrl.split('#')[0];
      const launchUrl = `${base}#neon_job=${jobId}&neon_port=${port}`;

      console.log(`[ExtensionTransport] Launching clean Chrome (0% CDP) Profile ${activeProfile.index} (${activeProfile.name})...`);
      let hider = null;
      if (!wasAlreadyOpen) {
        clearCrashState(profileDir);
        hider = startWindowHider();
        if (hider) {
          await hider.readyPromise;
          hideProc = hider.ps;
        }
      }
      const launchArgs = [
        `--user-data-dir=${profileDir}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-session-crashed-bubble',
        '--noerrdialogs',
        '--disable-backgrounding-occluded-windows',
        '--disable-renderer-backgrounding',
        '--blink-settings=imagesEnabled=false',
        '--js-flags=--max-old-space-size=1536',
        '--disk-cache-size=1',
        '--media-cache-size=1',
        '--window-size=900,650',
        launchUrl
      ];
      proc = spawn(chromeExe, launchArgs, { detached: false, stdio: 'ignore' });
      if (hider && hider.ps && proc && proc.pid) {
        try {
          hider.ps.stdin.write(`${proc.pid}\n`);
          hider.ps.stdin.end();
        } catch (_) {}
      }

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
