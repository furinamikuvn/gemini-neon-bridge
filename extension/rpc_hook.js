(() => {
  if (window.__neonRpcHookInstalled) return;
  window.__neonRpcHookInstalled = true;

  const QUOTA_RE = /QUOTA_EXCEEDED|RATE_LIMIT_EXCEEDED|RESOURCE_EXHAUSTED/i;
  const origFetch = window.fetch;

  function emitQuota(reason) {
    try {
      window.postMessage({ __neonBridgeRpc: true, reason: String(reason) }, '*');
    } catch (_) {}
  }

  window.fetch = async function (...args) {
    const reqUrl = typeof args[0] === 'string' ? args[0] : (args[0] && args[0].url) || '';
    const res = await origFetch.apply(this, args);
    try {
      if (res.status === 429) {
        emitQuota(`HTTP 429 Too Many Requests (${reqUrl.slice(0, 80)})`);
      } else if (reqUrl.includes('StreamGenerate') || reqUrl.includes('batchexecute')) {
        if (res.status >= 400) {
          emitQuota(`RPC Error HTTP ${res.status} (${reqUrl.slice(0, 80)})`);
        } else {
          const clone = res.clone();
          clone.text().then((text) => {
            if (QUOTA_RE.test(text)) {
              if (reqUrl.includes('StreamGenerate') || /"error"|code:\s*(429|8)/i.test(text)) {
                emitQuota('RPC Stream returned RESOURCE_EXHAUSTED / QUOTA_EXCEEDED');
              }
            }
          }).catch(() => {});
        }
      }
    } catch (_) {}
    return res;
  };
})();
