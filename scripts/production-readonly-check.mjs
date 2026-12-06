// Opt-in remote read-only production checks. A response is not proof of durable
// storage, browser rendering, upstream imagery or the current branch deployment.
const base = 'https://chandra-jet.vercel.app';
let failures = 0;
for (const path of ['/', '/api/health', '/api/config']) {
  const checkedUtc = new Date().toISOString();
  const result = { path, checkedUtc };
  try {
    const res = await fetch(base + path, { signal: AbortSignal.timeout(20000), redirect: 'follow' });
    result.status = res.status;
    result.contentType = res.headers.get('content-type');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    if (path === '/') {
      const html = await res.text();
      result.isHtml = /text\/html/i.test(result.contentType ?? '') && /<html/i.test(html);
      result.cspPresent = !!res.headers.get('content-security-policy');
      if (!result.isHtml) throw new Error('Frontend did not return HTML');
    } else {
      const json = await res.json();
      if (path === '/api/health') result.health = json;
      else result.config = { api_version: json.api_version, engine: json.engine, deployment: json.deployment,
        dem_ready: json.dem_ready, storage: json.storage, capabilities: json.capabilities };
    }
    result.outcome = 'HTTP_OK';
  } catch (e) { failures++; result.outcome = 'FAILED'; result.error = e instanceof Error ? e.message : String(e); }
  console.log('SUMMARY ' + JSON.stringify(result));
}
if (failures) process.exitCode = 1;
