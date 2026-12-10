const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const { BRIDGE_ROOT, DATA_ROOT } = require('./paths');

const POOL_STATE_FILE = path.join(BRIDGE_ROOT, 'config', 'pool_state.json');

function loadPlaywright() {
  const candidates = [
    path.join(BRIDGE_ROOT, 'node_modules', 'playwright-core'),
    path.join(BRIDGE_ROOT, 'node_modules', 'playwright'),
    'playwright-core',
    'playwright'
  ];
  for (const modPath of candidates) {
    try {
      return require(modPath);
    } catch (_) {}
  }
  return null;
}

class AccountPoolManager {
  constructor(stateFile = POOL_STATE_FILE) {
    this.stateFile = stateFile;
    this.state = this.loadState();
  }

  loadState() {
    try {
      if (fs.existsSync(this.stateFile)) {
        const parsed = JSON.parse(fs.readFileSync(this.stateFile, 'utf8'));
        this.updateCooldowns(parsed);
        return parsed;
      }
    } catch (_) {}
    return {
      version: '1.0',
      activeProfileIndex: 1,
      autoRotate: true,
      profiles: [
        {
          index: 1,
          name: 'Account 1 (Primary)',
          profileDir: path.join(DATA_ROOT, 'browser_profile_1'),
          status: 'UNCONFIGURED',
          account: null,
          cooldownUntil: null,
          lastUsedAt: null,
          totalRequests: 0,
          quotaHits: 0
        },
        {
          index: 2,
          name: 'Account 2 (Backup 1)',
          profileDir: path.join(DATA_ROOT, 'browser_profile_2'),
          status: 'UNCONFIGURED',
          account: null,
          cooldownUntil: null,
          lastUsedAt: null,
          totalRequests: 0,
          quotaHits: 0
        },
        {
          index: 3,
          name: 'Account 3 (Backup 2)',
          profileDir: path.join(DATA_ROOT, 'browser_profile_3'),
          status: 'UNCONFIGURED',
          account: null,
          cooldownUntil: null,
          lastUsedAt: null,
          totalRequests: 0,
          quotaHits: 0
        }
      ],
      lastHandoff: null,
      updatedAt: new Date().toISOString()
    };
  }

  saveState() {
    try {
      fs.mkdirSync(path.dirname(this.stateFile), { recursive: true });
      this.state.updatedAt = new Date().toISOString();
      const tmpPath = `${this.stateFile}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(this.state, null, 2), 'utf8');
      fs.renameSync(tmpPath, this.stateFile);
    } catch (e) {
      console.warn('[AccountPoolManager] Failed to save state:', e.message);
    }
  }

  updateCooldowns(stateObj) {
    const now = new Date();
    for (const p of stateObj.profiles) {
      if (p.status === 'COOLDOWN' && p.cooldownUntil && new Date(p.cooldownUntil) <= now) {
        p.status = 'READY';
        p.cooldownUntil = null;
      }
    }
  }

  getProfile(index) {
    this.updateCooldowns(this.state);
    return this.state.profiles.find((p) => p.index === Number(index));
  }

  markCooldown(index, minutes = 305) {
    const prof = this.getProfile(index);
    if (!prof) return;
    const cooldownDate = new Date(Date.now() + minutes * 60 * 1000);
    prof.status = 'COOLDOWN';
    prof.cooldownUntil = cooldownDate.toISOString();
    prof.quotaHits = (prof.quotaHits || 0) + 1;
    this.saveState();
    console.log(`[AccountPoolManager] Profile ${index} -> COOLDOWN until ${cooldownDate.toLocaleString()}`);
  }

  markSuccess(index, accountLabel = null) {
    const prof = this.getProfile(index);
    if (!prof) return;
    prof.status = 'READY';
    prof.cooldownUntil = null;
    prof.lastUsedAt = new Date().toISOString();
    prof.totalRequests = (prof.totalRequests || 0) + 1;
    if (accountLabel) prof.account = accountLabel;
    this.state.activeProfileIndex = index;
    this.saveState();
  }

  markAuthExpired(index) {
    const prof = this.getProfile(index);
    if (!prof) return;
    prof.status = 'AUTH_EXPIRED';
    this.saveState();
    console.warn(`[AccountPoolManager] Profile ${index} marked AUTH_EXPIRED`);
  }

  markConfigured(index, accountLabel) {
    const prof = this.getProfile(index);
    if (!prof) return;
    prof.status = 'READY';
    prof.account = accountLabel || 'Google Account Active';
    this.saveState();
  }

  selectNextAvailableProfile(currentIndex = null) {
    this.updateCooldowns(this.state);
    const startIdx = currentIndex || this.state.activeProfileIndex || 1;
    const count = this.state.profiles.length;

    for (let offset = (currentIndex ? 1 : 0); offset < count; offset++) {
      const idx = ((startIdx - 1 + offset) % count) + 1;
      const prof = this.getProfile(idx);
      if (prof && prof.status === 'READY') return prof;
    }

    const cooldowns = this.state.profiles.filter((p) => p.status === 'COOLDOWN');
    if (cooldowns.length > 0) {
      let earliest = null;
      for (const p of cooldowns) {
        const d = new Date(p.cooldownUntil);
        if (!earliest || d < earliest) earliest = d;
      }
      const err = new Error(`E_BRIDGE_204_ALL_EXHAUSTED: All profiles in 5h cooldown. Earliest unlock: ${earliest ? earliest.toLocaleTimeString() : 'Unknown'}`);
      err.code = 'E_BRIDGE_204';
      err.earliestUnlock = earliest;
      throw err;
    }

    const err = new Error('E_BRIDGE_102_NO_READY_ACCOUNT: No READY account found. Run --login <idx> first.');
    err.code = 'E_BRIDGE_102';
    throw err;
  }

  cleanZombieLocks(profileDir) {
    const lockFile = path.join(profileDir, '.bridge_pid.lock');
    if (fs.existsSync(lockFile)) {
      try {
        const data = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
        let isAlive = false;
        try {
          process.kill(data.pid, 0);
          isAlive = true;
        } catch (_) {}
        if (!isAlive) fs.unlinkSync(lockFile);
      } catch (_) {
        try { fs.unlinkSync(lockFile); } catch (__) {}
      }
    }
    for (const l of ['SingletonLock', 'SingletonCookie', 'SingletonSocket']) {
      const p = path.join(profileDir, l);
      if (fs.existsSync(p)) {
        try { fs.unlinkSync(p); } catch (_) {}
      }
    }
  }

  writePidLock(profileDir, profileIndex) {
    try {
      fs.writeFileSync(path.join(profileDir, '.bridge_pid.lock'), JSON.stringify({
        pid: process.pid,
        profileIndex,
        acquiredAt: new Date().toISOString()
      }, null, 2), 'utf8');
    } catch (_) {}
  }

  releasePidLock(profileDir) {
    const lockFile = path.join(profileDir, '.bridge_pid.lock');
    try {
      if (fs.existsSync(lockFile)) fs.unlinkSync(lockFile);
    } catch (_) {}
  }

  async launchContext(profileIndex, headless = true) {
    const pw = loadPlaywright();
    if (!pw) {
      throw new Error('playwright-core is not installed (run `npm install` in bridge/ or use `--transport extension`).');
    }
    const { chromium } = pw;
    const prof = this.getProfile(profileIndex);
    if (!prof) throw new Error(`Profile ${profileIndex} does not exist!`);

    const profileDir = prof.profileDir;
    fs.mkdirSync(profileDir, { recursive: true });
    this.cleanZombieLocks(profileDir);

    const channels = ['chrome', 'msedge'];
    let lastErr = null;
    for (const channel of channels) {
      try {
        const context = await chromium.launchPersistentContext(profileDir, {
          channel,
          headless,
          viewport: headless ? { width: 1440, height: 900 } : null,
          args: [
            '--disable-blink-features=AutomationControlled',
            '--no-first-run',
            '--no-default-browser-check',
            '--disable-background-timer-throttling',
            '--disable-backgrounding-occluded-windows',
            '--disable-renderer-backgrounding',
            ...(headless ? [] : ['--start-maximized'])
          ]
        });
        this.writePidLock(profileDir, profileIndex);
        await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'https://gemini.google.com' });
        return { context, profile: prof };
      } catch (err) {
        lastErr = err;
        if (err.message && err.message.includes('Process singleton')) {
          try {
            const cleanCmd = `Get-CimInstance Win32_Process -Filter "Name = 'chrome.exe'" | Where-Object { $_.CommandLine -like '*browser_profile_${profileIndex}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`;
            execSync(`powershell -NoProfile -Command "${cleanCmd}"`, { stdio: 'ignore' });
          } catch (_) {}
        }
      }
    }
    throw new Error(`Failed to launch Chromium for Profile ${profileIndex}: ${lastErr ? lastErr.message : 'Unknown'}`);
  }
}

module.exports = { AccountPoolManager, POOL_STATE_FILE };
