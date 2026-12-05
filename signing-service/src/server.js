import http from 'node:http';
import { mkdtemp, rm, writeFile, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { parseMultipart } from './multipart.mjs';
import { readBody } from './http-body.mjs';
import { runZsign, checkCert } from './zsign.mjs';
import { zsignOptions, injectArgs, welcomeArgs } from './options.mjs';
import { buildManifest } from './manifest.mjs';
import { publicHttpsURL } from './safe-url.mjs';
import { RateLimiter, JobQueue, IdempotencyStore, CircuitBreaker, IDEMPOTENCY_KEY, clientIP } from './resilience.mjs';
import { IpaCache } from './ipa-cache.mjs';
import * as metrics from './metrics.mjs';

const PORT = process.env.PORT || 8080;
const ORIGIN = process.env.ALLOWED_ORIGIN || '*'; // ثبّت دومين موقعك في الإنتاج بدل *
const MAX_BODY = (Number(process.env.MAX_BODY_MB) || 700) * 1024 * 1024;
const TTL_MS = 10 * 60 * 1000;
const pending = new Map(); // id -> { dir, ipaPath, bundleId, version, title, expires, used }
const num = (name, def) => { const v = Number(process.env[name]); return Number.isFinite(v) && v >= 0 ? v : def; };
const TEN_MIN = 10 * 60 * 1000;

/* حالة أنظمة الحماية. كل سيرفر له نسخته (الاختبارات تسوي سيرفر جديد لكل حالة). */
export function createContext(o = {}) {
  return {
    signLimiter: new RateLimiter({ capacity: o.signPer10Min ?? num('RATE_SIGN_PER_10MIN', 10), perMs: TEN_MIN }),
    checkLimiter: new RateLimiter({ capacity: o.checkPer10Min ?? num('RATE_CHECK_PER_10MIN', 30), perMs: TEN_MIN }),
    queue: new JobQueue({ concurrency: Math.max(1, o.concurrency ?? num('SIGN_CONCURRENCY', 2)), maxAdmitted: Math.max(1, o.queueMax ?? num('SIGN_QUEUE_MAX', 4)) }),
    idem: new IdempotencyStore({ ttlMs: TTL_MS }),
    breaker: new CircuitBreaker({ threshold: o.breakerThreshold ?? num('BREAKER_THRESHOLD', 5), cooldownMs: (o.breakerCooldownSec ?? num('BREAKER_COOLDOWN_SEC', 60)) * 1000 }),
    cache: new IpaCache({ dir: o.cacheDir || process.env.IPA_CACHE_DIR || path.join(tmpdir(), 'strongstore-ipa-cache'), maxBytes: (o.cacheMB ?? num('IPA_CACHE_MB', 1024)) * 1024 * 1024, ttlMs: num('IPA_CACHE_TTL_MIN', 360) * 60000, reserveBytes: Math.max(1024 * 1024 * 1024, 3 * MAX_BODY), freeBytes: o.freeBytes }),
    fetchTimeoutMs: (o.fetchTimeoutSec ?? num('IPA_FETCH_TIMEOUT_SEC', 180)) * 1000,
    fetch: o.fetch || ((u, init) => fetch(u, init)),
  };
}
const defaultCtx = createContext();

function sweep(ctx = defaultCtx) {
  const now = Date.now();
  for (const [id, e] of pending) if (now > e.expires) { pending.delete(id); rm(e.dir, { recursive: true, force: true }).catch(() => {}); }
  ctx.signLimiter.sweep(); ctx.checkLimiter.sweep(); ctx.idem.sweep();
}
const sweepTimer = setInterval(sweep, 60000); sweepTimer.unref?.();

function json(res, status, body, headers = {}) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': ORIGIN, 'access-control-expose-headers': 'retry-after, x-request-id, idempotent-replayed', 'cache-control': 'no-store', ...headers });
  res.end(JSON.stringify(body));
}
const reply = (status, body, headers) => ({ status, body, headers });
const busy = (status, reason, sec) => reply(status, { ok: false, reason, retryAfterSec: sec }, { 'retry-after': String(sec) });

/* جلب IPA من الكتالوج: كاش أولاً، وبعدين قاطع الدائرة لكل موقع، ومهلة للتنزيل */
async function fetchIpa(rawUrl, ctx) {
  const u = publicHttpsURL(rawUrl);
  if (!u) return { error: reply(400, { ok: false, reason: 'bad_ipa_url' }) };
  const cached = await ctx.cache.get(u.href);
  metrics.inc('ipa_cache_total', { result: cached ? 'hit' : 'miss' });
  if (cached) return { data: cached };
  const host = u.hostname;
  if (!ctx.breaker.allow(host)) { metrics.inc('upstream_rejected_total'); return { error: busy(503, 'upstream_unavailable', Math.ceil(ctx.breaker.cooldown / 1000)) }; }
  let buf;
  try {
    const r = await ctx.fetch(u.href, { redirect: 'follow', signal: AbortSignal.timeout(ctx.fetchTimeoutMs) });
    if (!r.ok) {
      await r.body?.cancel?.();
      /* 5xx و 429 تعني الموقع نفسه متعطل. 404 مثلاً مشكلة بالرابط مو بالموقع */
      if (r.status >= 500 || r.status === 429) ctx.breaker.failure(host); else ctx.breaker.success(host);
      return { error: reply(502, { ok: false, reason: 'ipa_fetch_failed' }) };
    }
    if (Number(r.headers.get('content-length')) > MAX_BODY) { await r.body?.cancel?.(); ctx.breaker.success(host); return { error: reply(413, { ok: false, reason: 'file_too_large' }) }; }
    buf = Buffer.from(await r.arrayBuffer());
  } catch {
    ctx.breaker.failure(host); metrics.inc('upstream_failures_total');
    return { error: reply(502, { ok: false, reason: 'ipa_fetch_failed' }) };
  }
  ctx.breaker.success(host);
  if (buf.length > MAX_BODY) return { error: reply(413, { ok: false, reason: 'file_too_large' }) };
  if (buf[0] !== 0x50 || buf[1] !== 0x4b) return { error: reply(400, { ok: false, reason: 'not_an_ipa' }) };
  await ctx.cache.put(u.href, buf).catch(() => false);
  return { data: buf };
}
function baseURL(req) { return (process.env.PUBLIC_BASE_URL || `https://${req.headers.host}`).replace(/\/$/, ''); }

/* الغلاف: Idempotency ثم Rate Limiting ثم حجز مكان بالطابور، وبعدها التوقيع نفسه */
export async function handleSign(req, res, ctx = defaultCtx) {
  const ip = clientIP(req);
  const rawKey = req.headers['idempotency-key'];
  let idKey = null;
  if (rawKey !== undefined) {
    if (!IDEMPOTENCY_KEY.test(rawKey)) { req.resume(); return json(res, 400, { ok: false, reason: 'bad_idempotency_key' }); }
    idKey = ip + '|' + rawKey;
    const prev = ctx.idem.get(idKey);
    if (prev) {
      /* نفس الطلب وصل مرة ثانية (إعادة محاولة بعد انقطاع النت مثلاً): نرجّع نفس النتيجة بدون توقيع جديد */
      req.resume(); metrics.inc('idempotent_replays_total');
      const r = await prev.promise;
      return json(res, r.status, r.body, { ...r.headers, 'idempotent-replayed': 'true' });
    }
  }
  const wait = ctx.signLimiter.take(ip);
  if (wait) { req.resume(); metrics.inc('rate_limited_total', { route: '/sign' }); const r = busy(429, 'rate_limited', wait); return json(res, r.status, r.body, r.headers); }
  const release = ctx.queue.admit();
  if (!release) { req.resume(); metrics.inc('queue_rejected_total'); const r = busy(503, 'server_busy', 30); return json(res, r.status, r.body, r.headers); }
  const p = signCore(req, ctx).finally(release);
  if (idKey) ctx.idem.track(idKey, p);
  const r = await p;
  metrics.inc('sign_results_total', { status: r.status });
  return json(res, r.status, r.body, r.headers);
}

async function signCore(req, ctx) {
  let dir;
  try {
    const body = await readBody(req, MAX_BODY);
    const { fields, files, lists } = parseMultipart(body, req.headers['content-type']);
    if (!files.p12 || !files.profile) return reply(400, { ok: false, reason: 'missing_files' });
    if (!files.ipa && !fields.ipaUrl) return reply(400, { ok: false, reason: 'missing_files' });
    const bundleId = String(fields.bundleId || '').trim();
    if (!bundleId) return reply(400, { ok: false, reason: 'missing_bundle_id' });
    const version = String(fields.version || '1.0').trim();
    const title = String(fields.title || 'App').trim();
    const password = fields.password || '';

    dir = await mkdtemp(path.join(tmpdir(), 'sign-'));
    const ipaPath = path.join(dir, 'in.ipa');
    const p12Path = path.join(dir, 'c.p12');
    const profilePath = path.join(dir, 'p.mobileprovision');
    const outPath = path.join(dir, 'out.ipa');

    let ipaBytes = files.ipa?.data;
    if (!ipaBytes) {
      const got = await fetchIpa(fields.ipaUrl, ctx);
      if (got.error) return got.error;
      ipaBytes = got.data;
    }
    await Promise.all([writeFile(ipaPath, ipaBytes), writeFile(p12Path, files.p12.data), writeFile(profilePath, files.profile.data)]);

    /* خيارات التعديل: معرف/اسم/إصدار جديد، مشاركة الملفات، حذف الإضافات... + حقن dylib/deb + أيقونة */
    let opts, extra;
    try {
      opts = zsignOptions(fields);
      extra = [...opts.extra, ...welcomeArgs(fields), ...await injectArgs(lists.dylib || [], dir, opts.weak)];
      if (files.icon?.data?.length) { const iconPath = path.join(dir, 'icon.png'); await writeFile(iconPath, files.icon.data); extra.push('-I', iconPath); }
    } catch (e) {
      if (e?.code === 'bad_option') return reply(400, { ok: false, reason: e.reason });
      throw e;
    }
    try {
      /* الطابور: عدد محدود من zsign يشتغل سوا، حتى ما تخلص ذاكرة السيرفر */
      await ctx.queue.run(async () => {
        const t0 = process.hrtime.bigint();
        try { await runZsign({ ipa: ipaPath, p12: p12Path, password, profile: profilePath, out: outPath, extra }); }
        finally { metrics.observeSignSeconds(Number(process.hrtime.bigint() - t0) / 1e9); }
      });
    } catch {
      return reply(422, { ok: false, reason: 'sign_failed' });
    } finally {
      /* السر والملف الأصلي يُحذفان فوراً بغض النظر عن النتيجة */
      await rm(p12Path, { force: true }).catch(() => {});
      await rm(ipaPath, { force: true }).catch(() => {});
      await rm(profilePath, { force: true }).catch(() => {});
    }
    const signed = await stat(outPath).catch(() => null);
    if (!signed || !signed.size) return reply(500, { ok: false, reason: 'no_output' });

    const id = crypto.randomBytes(16).toString('hex');
    /* المانيفست لازم يطابق المعرف والاسم الجديدين، وإلا iOS يرفض التثبيت */
    pending.set(id, { dir, ipaPath: outPath, bundleId: opts.newId || bundleId, version: opts.newVersion || version, title: opts.newName || title, expires: Date.now() + TTL_MS, used: 0 });
    dir = null; // لا تُحذف في finally بعد تسجيلها للتنزيل
    return reply(200, { ok: true, manifestURL: `${baseURL(req)}/m/${id}.plist`, expiresInSec: TTL_MS / 1000 });
  } catch (err) {
    if (err?.code === 'too_large') return reply(413, { ok: false, reason: 'file_too_large' });
    if (err?.code === 'bad_request') return reply(400, { ok: false, reason: 'bad_request' });
    console.error('sign_request_failed');
    return reply(500, { ok: false, reason: 'server_error' });
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

export function serveManifest(req, res, id) {
  const e = pending.get(id);
  if (!e || Date.now() > e.expires) return json(res, 404, { ok: false, reason: 'expired' });
  const xml = buildManifest({ ipaURL: `${baseURL(req)}/dl/${id}/app.ipa`, bundleId: e.bundleId, version: e.version, title: e.title });
  res.writeHead(200, { 'content-type': 'text/xml; charset=utf-8', 'access-control-allow-origin': ORIGIN, 'cache-control': 'no-store' });
  res.end(xml);
}

/* Range: "bytes=a-b" أو "bytes=a-" أو "bytes=-n" (مدى واحد). يرجع null إذا ما اكو، false إذا غلط */
export function parseRange(header, size) {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header).trim());
  if (!m || (m[1] === '' && m[2] === '')) return false;
  let start, end;
  if (m[1] === '') { const n = Number(m[2]); if (!n) return false; start = Math.max(0, size - n); end = size - 1; }
  else { start = Number(m[1]); end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1); }
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= size) return false;
  return { start, end };
}

const MAX_DL_REQUESTS = 60; // حد للطلبات على نفس الرابط (الاستكمال يسوي عدة طلبات)

export async function serveDownload(req, res, id) {
  const e = pending.get(id);
  if (!e || Date.now() > e.expires) { res.writeHead(404); return res.end(); }
  const info = await stat(e.ipaPath).catch(() => null);
  if (!info) { res.writeHead(404); return res.end(); }
  e.requests = (e.requests || 0) + 1;
  if (e.requests > MAX_DL_REQUESTS) { res.writeHead(429); return res.end(); }
  const size = info.size;
  const base = { 'content-type': 'application/octet-stream', 'accept-ranges': 'bytes', 'cache-control': 'no-store' };
  /* HEAD: معلومات بس، ما تنحسب تنزيل */
  if (req.method === 'HEAD') { res.writeHead(200, { ...base, 'content-length': size }); return res.end(); }
  const range = parseRange(req.headers.range, size);
  if (range === false) { res.writeHead(416, { ...base, 'content-range': `bytes */${size}` }); return res.end(); }
  const { start, end } = range || { start: 0, end: size - 1 };
  if (range) res.writeHead(206, { ...base, 'content-length': end - start + 1, 'content-range': `bytes ${start}-${end}/${size}` });
  else res.writeHead(200, { ...base, 'content-length': size });
  /* بث الملف بدل تحميله كامل بالذاكرة، وبقطع كبيرة حتى يكون أسرع */
  const complete = await new Promise(done => {
    const st = createReadStream(e.ipaPath, { start, end, highWaterMark: 1 << 20 });
    st.on('error', () => { res.destroy(); done(false); });
    res.on('close', () => done(res.writableFinished));
    st.pipe(res);
  });
  /* التنزيل ينحسب بس إذا وصل لآخر بايت فعلاً. التنزيل المقطوع ما يضيّع الرابط، فالمستخدم يگدر يكمل */
  if (complete && end === size - 1) e.used++;
  if (e.used >= 2 && pending.get(id) === e) { pending.delete(id); rm(e.dir, { recursive: true, force: true }).catch(() => {}); }
}

/* فحص الشهادة (هل ألغتها Apple؟). الملفات تنحذف فوراً بعد الفحص. */
export async function handleCheck(req, res, ctx = defaultCtx) {
  const wait = ctx.checkLimiter.take(clientIP(req));
  if (wait) { req.resume(); metrics.inc('rate_limited_total', { route: '/check' }); const r = busy(429, 'rate_limited', wait); return json(res, r.status, r.body, r.headers); }
  let dir;
  try {
    const body = await readBody(req, 5 * 1024 * 1024);
    const { fields, files } = parseMultipart(body, req.headers['content-type']);
    if (!files.p12 || !files.profile) return json(res, 400, { ok: false, reason: 'missing_files' });
    dir = await mkdtemp(path.join(tmpdir(), 'check-'));
    const p12 = path.join(dir, 'c.p12'), profile = path.join(dir, 'p.mobileprovision');
    await Promise.all([writeFile(p12, files.p12.data), writeFile(profile, files.profile.data)]);
    const r = await checkCert({ p12, password: fields.password || '', profile });
    return json(res, 200, { ok: true, ...r });
  } catch (err) {
    if (err?.code === 'too_large') return json(res, 413, { ok: false, reason: 'file_too_large' });
    return json(res, 500, { ok: false, reason: 'server_error' });
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

export const CAPABILITIES = { ok: true, version: 2, options: ['newBundleId', 'newName', 'newVersion', 'minOS', 'enableDocs', 'rmExtensions', 'rmWatch', 'rmUISD', 'rmProvision', 'weak', 'dylib', 'deb', 'icon', 'check'] };

export function createServer(options = {}) {
  const ctx = options.ctx || (Object.keys(options).length ? createContext(options) : createContext());
  const q = () => ctx.queue.stats();
  metrics.gauge('queue_admitted', () => q().admitted);
  metrics.gauge('queue_running', () => q().running);
  metrics.gauge('queue_waiting', () => q().waiting);
  metrics.gauge('ipa_cache_bytes', () => ctx.cache.stats().bytes);
  metrics.gauge('ipa_cache_files', () => ctx.cache.stats().files);
  metrics.gauge('pending_downloads', () => pending.size);
  metrics.gauge('circuit_open_hosts', () => ctx.breaker.openCount());

  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    /* Observability: معرّف لكل طلب يرجع بالهيدر، وسطر سجل واحد عند الانتهاء */
    const given = String(req.headers['x-request-id'] || '');
    const reqId = /^[A-Za-z0-9_-]{8,64}$/.test(given) ? given : crypto.randomBytes(8).toString('hex');
    res.setHeader('x-request-id', reqId);
    const t0 = Date.now(), route = metrics.routeOf(url.pathname);
    res.on('finish', () => {
      metrics.inc('requests_total', { route, status: res.statusCode });
      metrics.logLine({ id: reqId, method: req.method, route, status: res.statusCode, ms: Date.now() - t0 });
    });

    if (req.method === 'OPTIONS') { res.writeHead(204, { 'access-control-allow-origin': ORIGIN, 'access-control-allow-headers': 'content-type, idempotency-key, x-request-id', 'access-control-allow-methods': 'POST, GET, HEAD, OPTIONS' }); return res.end(); }
    if (req.method === 'POST' && url.pathname === '/sign') return handleSign(req, res, ctx);
    const m = /^\/m\/([0-9a-f]{32})\.plist$/.exec(url.pathname); if (m) return serveManifest(req, res, m[1]);
    const d = /^\/dl\/([0-9a-f]{32})\/app\.ipa$/.exec(url.pathname); if (d) return serveDownload(req, res, d[1]);
    if (req.method === 'POST' && url.pathname === '/check') return handleCheck(req, res, ctx);
    if (url.pathname === '/capabilities') return json(res, 200, CAPABILITIES);
    if (url.pathname === '/healthz') { res.writeHead(200); return res.end('ok'); }
    if (url.pathname === '/metrics') {
      const token = process.env.METRICS_TOKEN;
      if (token && req.headers.authorization !== `Bearer ${token}`) { res.writeHead(401); return res.end(); }
      res.writeHead(200, { 'content-type': 'text/plain; version=0.0.4', 'cache-control': 'no-store' });
      return res.end(metrics.render());
    }
    res.writeHead(404); res.end();
  });
}

if (import.meta.url === `file://${process.argv[1]}`) createServer().listen(PORT, () => console.log('signing service on', PORT));
