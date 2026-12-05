/* أنظمة حماية السيرفر: تحديد الطلبات (Rate Limiting)، طابور التوقيع (Queue)،
   منع التكرار (Idempotency)، وقاطع الدائرة (Circuit Breaker).
   كلها بالذاكرة لأن الخدمة نسخة واحدة (انظر README: --max-instances 1). */

/* ===== Rate Limiting: دلو توكنات لكل IP ===== */
export class RateLimiter {
  /* capacity: أقصى عدد طلبات متتالية، perMs: الوقت اللي يرجع فيه الدلو ممتلئ */
  constructor({ capacity, perMs, now = Date.now }) {
    this.capacity = capacity; this.rate = capacity / perMs; this.now = now; this.buckets = new Map();
  }
  /* يرجّع 0 إذا مسموح، أو عدد الثواني المطلوب انتظارها */
  take(key) {
    const t = this.now();
    const b = this.buckets.get(key) || { tokens: this.capacity, ts: t };
    b.tokens = Math.min(this.capacity, b.tokens + (t - b.ts) * this.rate); b.ts = t;
    if (b.tokens >= 1) { b.tokens -= 1; this.buckets.set(key, b); return 0; }
    this.buckets.set(key, b);
    return Math.max(1, Math.ceil((1 - b.tokens) / this.rate / 1000));
  }
  sweep() { const t = this.now(); for (const [k, b] of this.buckets) if (b.tokens + (t - b.ts) * this.rate >= this.capacity) this.buckets.delete(k); }
}

/* عنوان العميل. على Render الطلب يمر من Cloudflare، وهو يكتب IP الحقيقي بـ CF-Connecting-IP
   (ويمسح أي قيمة يرسلها العميل). خلف Caddy أو Cloud Run نعتمد آخر عنصر بـ X-Forwarded-For
   لأنه اللي أضافه البروكسي، والعناصر اللي قبله ممكن يزوّرها العميل. TRUST_PROXY=0 يتجاهل الهيدرات. */
export function clientIP(req, trustProxy = process.env.TRUST_PROXY !== '0') {
  if (!trustProxy) return req.socket?.remoteAddress || 'unknown';
  const h = req.headers;
  const direct = String(h['cf-connecting-ip'] || h['true-client-ip'] || '').trim();
  if (direct) return direct;
  const last = String(h['x-forwarded-for'] || '').split(',').map(s => s.trim()).filter(Boolean).pop();
  return last || req.socket?.remoteAddress || 'unknown';
}

/* ===== Queue: عدد محدود من عمليات zsign بنفس الوقت، والباقي ينتظر بالدور ===== */
export class JobQueue {
  /* concurrency: كم توقيع يشتغل سوا. maxAdmitted: أقصى عدد طلبات مقبولة (ترفع + تنتظر + تشتغل) */
  constructor({ concurrency, maxAdmitted }) {
    this.concurrency = concurrency; this.maxAdmitted = maxAdmitted;
    this.admitted = 0; this.running = 0; this.waiting = [];
  }
  /* حجز مكان قبل قراءة الملف حتى ما ينقرأ 700MB وبعدين يترفض */
  admit() { if (this.admitted >= this.maxAdmitted) return null; this.admitted++; let done = false; return () => { if (!done) { done = true; this.admitted--; } }; }
  async run(fn) {
    if (this.running >= this.concurrency) await new Promise(r => this.waiting.push(r));
    this.running++;
    try { return await fn(); } finally { this.running--; this.waiting.shift()?.(); }
  }
  stats() { return { admitted: this.admitted, running: this.running, waiting: this.waiting.length }; }
}

/* ===== Idempotency: نفس المفتاح = نفس النتيجة، بدون توقيع مرتين ===== */
export const IDEMPOTENCY_KEY = /^[A-Za-z0-9_-]{8,64}$/;
export class IdempotencyStore {
  constructor({ ttlMs, max = 1000, now = Date.now }) { this.ttl = ttlMs; this.max = max; this.now = now; this.map = new Map(); }
  get(key) { const e = this.map.get(key); if (e && this.now() > e.expires) { this.map.delete(key); return null; } return e || null; }
  /* يسجّل وعد النتيجة. لا تُحفظ أخطاء السيرفر (5xx) حتى تقدر تعيد المحاولة */
  track(key, promise) {
    if (this.map.size >= this.max) this.map.delete(this.map.keys().next().value);
    const e = { promise, expires: this.now() + this.ttl };
    this.map.set(key, e);
    promise.then(r => { if (!r || r.status >= 500) this.map.delete(key); }, () => this.map.delete(key));
    return e;
  }
  sweep() { const t = this.now(); for (const [k, e] of this.map) if (t > e.expires) this.map.delete(k); }
}

/* ===== Circuit Breaker: إذا موقع التنزيل فشل كثير، نوقف الطلبات عليه مؤقتاً ===== */
export class CircuitBreaker {
  constructor({ threshold = 5, cooldownMs = 60000, now = Date.now } = {}) { this.threshold = threshold; this.cooldown = cooldownMs; this.now = now; this.hosts = new Map(); }
  #get(h) { let s = this.hosts.get(h); if (!s) { s = { failures: 0, openUntil: 0, probing: false }; this.hosts.set(h, s); } return s; }
  /* closed: طبيعي، open: موقوف، half-open: نسمح بطلب تجربة واحد بعد انتهاء المهلة */
  state(h) { const s = this.hosts.get(h); if (!s || s.failures < this.threshold) return 'closed'; return this.now() < s.openUntil ? 'open' : 'half-open'; }
  allow(h) {
    const st = this.state(h);
    if (st === 'closed') return true;
    if (st === 'open') return false;
    const s = this.#get(h); if (s.probing) return false; s.probing = true; return true;
  }
  success(h) { this.hosts.delete(h); }
  failure(h) {
    const s = this.#get(h); s.probing = false; s.failures++;
    if (s.failures >= this.threshold) s.openUntil = this.now() + this.cooldown;
  }
  openCount() { let n = 0; for (const h of this.hosts.keys()) if (this.state(h) !== 'closed') n++; return n; }
}
