import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
process.env.ZSIGN_BIN = new URL('./bin/fake-zsign.cjs', import.meta.url).pathname;
process.env.MAX_BODY_MB = '2';
process.env.LOG_REQUESTS = '0';
const { createServer } = await import('../src/server.js');
const { RateLimiter, CircuitBreaker, JobQueue, clientIP } = await import('../src/resilience.mjs');
const { IpaCache } = await import('../src/ipa-cache.mjs');

const tmp = () => mkdtempSync(path.join(tmpdir(), 'res-'));
function listen(opts) { const s = createServer({ cacheDir: tmp(), freeBytes: async () => 100 * 2 ** 30, ...opts }); return new Promise(r => s.listen(0, () => r(s))); }
function request(server, method, p, { parts, headers = {} } = {}) {
  let body = null, h = { ...headers };
  if (parts) {
    const b = 'TB' + Math.random().toString(16).slice(2), chunks = [];
    for (const x of parts) {
      chunks.push(Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="${x.name}"${x.filename ? `; filename="${x.filename}"` : ''}\r\n\r\n`));
      chunks.push(Buffer.isBuffer(x.value) ? x.value : Buffer.from(String(x.value)), Buffer.from('\r\n'));
    }
    chunks.push(Buffer.from(`--${b}--\r\n`)); body = Buffer.concat(chunks); h['content-type'] = `multipart/form-data; boundary=${b}`;
  }
  return new Promise((resolve, reject) => {
    const req = http.request({ port: server.address().port, path: p, method, headers: h }, res => {
      const bufs = []; res.on('data', c => bufs.push(c));
      res.on('end', () => { const text = Buffer.concat(bufs).toString(); let json = null; try { json = JSON.parse(text); } catch {} resolve({ status: res.statusCode, headers: res.headers, text, json }); });
    });
    req.on('error', reject); req.end(body);
  });
}
const creds = [{ name: 'password', value: 'secret' }, { name: 'p12', filename: 'c.p12', value: Buffer.from([9, 9, 9]) }, { name: 'profile', filename: 'p.mobileprovision', value: Buffer.from('<plist/>') }];
const upload = [{ name: 'bundleId', value: 'com.example.app' }, ...creds, { name: 'ipa', filename: 'a.ipa', value: Buffer.from([80, 75, 3, 4]) }];
const fromUrl = url => [{ name: 'bundleId', value: 'com.example.app' }, ...creds, { name: 'ipaUrl', value: url }];
const ipaResponse = () => new Response(new Uint8Array([80, 75, 3, 4, 7]), { status: 200 });

test('rate limiting: /sign returns 429 with Retry-After once the bucket is empty', async () => {
  const s = await listen({ signPer10Min: 2 });
  try {
    assert.equal((await request(s, 'POST', '/sign', { parts: upload })).status, 200);
    assert.equal((await request(s, 'POST', '/sign', { parts: upload })).status, 200);
    const r = await request(s, 'POST', '/sign', { parts: upload });
    assert.equal(r.status, 429); assert.equal(r.json.reason, 'rate_limited'); assert.ok(Number(r.headers['retry-after']) > 0);
  } finally { s.close(); }
});

test('rate limiting: /check has its own limit', async () => {
  const s = await listen({ checkPer10Min: 1 });
  try {
    assert.equal((await request(s, 'POST', '/check', { parts: creds })).status, 200);
    assert.equal((await request(s, 'POST', '/check', { parts: creds })).status, 429);
    assert.equal((await request(s, 'POST', '/sign', { parts: upload })).status, 200);
  } finally { s.close(); }
});

test('idempotency: a retried request with the same key signs once and returns the same link', async () => {
  const count = path.join(tmp(), 'count'); process.env.FAKE_ZSIGN_COUNT = count;
  const s = await listen();
  try {
    const headers = { 'idempotency-key': 'retry-key-12345' };
    const [a, b] = await Promise.all([request(s, 'POST', '/sign', { parts: upload, headers }), request(s, 'POST', '/sign', { parts: upload, headers })]);
    assert.equal(a.status, 200); assert.equal(b.status, 200);
    assert.equal(a.json.manifestURL, b.json.manifestURL);
    assert.equal(readFileSync(count, 'utf8').length, 1);
    const c = await request(s, 'POST', '/sign', { parts: upload, headers: { 'idempotency-key': 'another-key-999' } });
    assert.notEqual(c.json.manifestURL, a.json.manifestURL);
    const bad = await request(s, 'POST', '/sign', { parts: upload, headers: { 'idempotency-key': 'x' } });
    assert.equal(bad.status, 400);
  } finally { s.close(); delete process.env.FAKE_ZSIGN_COUNT; }
});

test('idempotency: failed signs are not remembered, so the user can retry', async () => {
  const s = await listen();
  try {
    const headers = { 'idempotency-key': 'wrong-pass-key-1' };
    const wrong = upload.map(p => p.name === 'password' ? { ...p, value: 'WRONG' } : p);
    assert.equal((await request(s, 'POST', '/sign', { parts: wrong, headers })).status, 422);
    const again = await request(s, 'POST', '/sign', { parts: wrong, headers });
    assert.equal(again.headers['idempotent-replayed'], 'true'); // 4xx نتيجة نهائية لنفس الطلب
  } finally { s.close(); }
});

test('queue: zsign runs one at a time and extra requests get 503 server_busy', async () => {
  process.env.FAKE_ZSIGN_DELAY_MS = '300';
  const s = await listen({ concurrency: 1, queueMax: 2, signPer10Min: 50 });
  try {
    const t0 = Date.now();
    const all = await Promise.all([1, 2, 3].map(() => request(s, 'POST', '/sign', { parts: upload })));
    const codes = all.map(r => r.status).sort();
    assert.deepEqual(codes, [200, 200, 503]);
    assert.equal(all.find(r => r.status === 503).json.reason, 'server_busy');
    assert.ok(Date.now() - t0 >= 550, 'the two accepted jobs ran one after the other');
  } finally { s.close(); delete process.env.FAKE_ZSIGN_DELAY_MS; }
});

test('cache: the same catalog IPA is downloaded once', async () => {
  let calls = 0;
  const s = await listen({ fetch: async () => { calls++; return ipaResponse(); } });
  try {
    for (let i = 0; i < 3; i++) assert.equal((await request(s, 'POST', '/sign', { parts: fromUrl('https://cdn.example.com/app.ipa') })).status, 200);
    assert.equal(calls, 1);
    await request(s, 'POST', '/sign', { parts: fromUrl('https://cdn.example.com/other.ipa') });
    assert.equal(calls, 2);
    assert.match((await request(s, 'GET', '/metrics')).text, /strongstore_ipa_cache_total\{result="hit"\} 2/);
  } finally { s.close(); }
});

test('circuit breaker: a failing host is skipped after repeated 5xx, other hosts still work', async () => {
  const hits = {};
  const s = await listen({ breakerThreshold: 2, breakerCooldownSec: 60, fetch: async u => { const h = new URL(u).hostname; hits[h] = (hits[h] || 0) + 1; return h === 'down.example.com' ? new Response('', { status: 503 }) : ipaResponse(); } });
  try {
    for (let i = 0; i < 2; i++) assert.equal((await request(s, 'POST', '/sign', { parts: fromUrl(`https://down.example.com/a${i}.ipa`) })).status, 502);
    const open = await request(s, 'POST', '/sign', { parts: fromUrl('https://down.example.com/a9.ipa') });
    assert.equal(open.status, 503); assert.equal(open.json.reason, 'upstream_unavailable'); assert.ok(open.headers['retry-after']);
    assert.equal(hits['down.example.com'], 2, 'no request reaches the host while the circuit is open');
    assert.equal((await request(s, 'POST', '/sign', { parts: fromUrl('https://up.example.com/a.ipa') })).status, 200);
  } finally { s.close(); }
});

test('circuit breaker: 404 is the link\'s fault, not the host\'s', async () => {
  let calls = 0;
  const s = await listen({ breakerThreshold: 1, fetch: async () => { calls++; return new Response('', { status: 404 }); } });
  try {
    for (let i = 0; i < 3; i++) assert.equal((await request(s, 'POST', '/sign', { parts: fromUrl(`https://cdn.example.com/x${i}.ipa`) })).status, 502);
    assert.equal(calls, 3);
  } finally { s.close(); }
});

test('observability: request id header, metrics endpoint, optional token', async () => {
  const s = await listen();
  try {
    const r = await request(s, 'GET', '/healthz', { headers: { 'x-request-id': 'abc12345-test' } });
    assert.equal(r.headers['x-request-id'], 'abc12345-test');
    assert.match((await request(s, 'GET', '/capabilities')).headers['x-request-id'], /^[0-9a-f]{16}$/);
    await request(s, 'POST', '/sign', { parts: upload });
    const m = (await request(s, 'GET', '/metrics')).text;
    assert.match(m, /strongstore_requests_total\{route="\/sign",status="200"\} \d+/);
    assert.match(m, /strongstore_sign_seconds_count \d+/);
    assert.match(m, /strongstore_queue_running 0/);
    assert.doesNotMatch(m, /com\.example|secret/);
    process.env.METRICS_TOKEN = 'tok';
    assert.equal((await request(s, 'GET', '/metrics')).status, 401);
    assert.equal((await request(s, 'GET', '/metrics', { headers: { authorization: 'Bearer tok' } })).status, 200);
  } finally { s.close(); delete process.env.METRICS_TOKEN; }
});

test('unit: token bucket refills over time', () => {
  let now = 0; const rl = new RateLimiter({ capacity: 2, perMs: 1000, now: () => now });
  assert.equal(rl.take('a'), 0); assert.equal(rl.take('a'), 0); assert.ok(rl.take('a') > 0);
  assert.equal(rl.take('b'), 0);
  now = 600; assert.equal(rl.take('a'), 0);
});

test('unit: breaker allows one probe after cooldown, closes on success', () => {
  let now = 0; const b = new CircuitBreaker({ threshold: 2, cooldownMs: 1000, now: () => now });
  b.failure('h'); assert.equal(b.state('h'), 'closed'); b.failure('h'); assert.equal(b.state('h'), 'open'); assert.equal(b.allow('h'), false);
  now = 1500; assert.equal(b.allow('h'), true); assert.equal(b.allow('h'), false);
  b.success('h'); assert.equal(b.state('h'), 'closed');
});

test('unit: client IP uses the proxy-added (last) X-Forwarded-For entry, not a spoofed one', () => {
  const req = { headers: { 'x-forwarded-for': '1.1.1.1, 9.9.9.9' }, socket: { remoteAddress: '10.0.0.1' } };
  assert.equal(clientIP(req, true), '9.9.9.9');
  assert.equal(clientIP(req, false), '10.0.0.1');
  /* Render خلف Cloudflare: الـ IP الحقيقي بـ CF-Connecting-IP حتى لو XFF آخره IP البروكسي */
  assert.equal(clientIP({ headers: { 'cf-connecting-ip': '7.7.7.7', 'x-forwarded-for': '7.7.7.7, 172.68.0.1' } }, true), '7.7.7.7');
});

test('rate limit buckets are per real client behind Cloudflare, not shared by the proxy IP', async () => {
  const s = await listen({ signPer10Min: 1 });
  try {
    const via = ip => ({ 'cf-connecting-ip': ip, 'x-forwarded-for': `${ip}, 10.0.0.9` });
    assert.equal((await request(s, 'POST', '/sign', { parts: upload, headers: via('1.1.1.1') })).status, 200);
    assert.equal((await request(s, 'POST', '/sign', { parts: upload, headers: via('2.2.2.2') })).status, 200);
    assert.equal((await request(s, 'POST', '/sign', { parts: upload, headers: via('1.1.1.1') })).status, 429);
  } finally { s.close(); }
});

test('cache never eats the disk space signing needs', async () => {
  const c = new IpaCache({ dir: tmp(), maxBytes: 1000, ttlMs: 1000, reserveBytes: 500, freeBytes: async () => 520 });
  assert.equal(await c.put('a', Buffer.alloc(30)), false);
  const roomy = new IpaCache({ dir: tmp(), maxBytes: 1000, ttlMs: 1000, reserveBytes: 500, freeBytes: async () => 10000 });
  assert.equal(await roomy.put('a', Buffer.alloc(30)), true);
});

test('unit: cache evicts least-recently-used files when full and expires old ones', async () => {
  let now = 0; const dir = tmp(); const c = new IpaCache({ dir, maxBytes: 100, ttlMs: 1000, now: () => now, freeBytes: async () => 1e12 });
  for (const k of ['a', 'b', 'c', 'd']) { assert.equal(await c.put(k, Buffer.alloc(25)), true); now++; }
  await c.get('a'); now++;                       // a صار أحدث استخدام، b الأقدم
  await c.put('e', Buffer.alloc(25));            // يتجاوز 100 → يحذف b
  assert.ok(await c.get('a')); assert.equal(await c.get('b'), null); assert.ok(await c.get('e'));
  assert.equal(c.stats().bytes, 100);
  assert.equal(await c.put('huge', Buffer.alloc(30)), false); // أكبر من ربع الكاش
  now = 5000; assert.equal(await c.get('a'), null);
});

test('unit: queue admission is released exactly once', () => {
  const q = new JobQueue({ concurrency: 1, maxAdmitted: 1 });
  const r = q.admit(); assert.ok(r); assert.equal(q.admit(), null); r(); r(); assert.equal(q.stats().admitted, 0);
});
