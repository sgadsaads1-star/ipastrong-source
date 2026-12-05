/* كاش ملفات IPA المجلوبة من الكتالوج (ipaUrl). التطبيقات المشهورة يوقّعها ناس كثير،
   فبدل ما ننزّل نفس الملف كل مرة نخليه على القرص لمدة محدودة.
   يُستخدم فقط لروابط الكتالوج العامة، أبداً لملفات المستخدم المرفوعة أو الشهادات. */
import { mkdir, readFile, writeFile, rm, statfs } from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

export class IpaCache {
  /* reserveBytes: مساحة فاضية لازم تبقى على القرص للتوقيع نفسه، الكاش ما ياخذها أبداً */
  constructor({ dir, maxBytes, ttlMs, reserveBytes = 0, now = Date.now, freeBytes }) {
    this.dir = dir; this.max = maxBytes; this.ttl = ttlMs; this.now = now; this.reserve = reserveBytes;
    this.freeBytes = freeBytes || (async d => { const s = await statfs(d); return s.bavail * s.bsize; });
    this.entries = new Map(); // key -> { file, size, used, expires }
    this.size = 0; this.ready = null;
  }
  #init() { return this.ready ||= rm(this.dir, { recursive: true, force: true }).then(() => mkdir(this.dir, { recursive: true })); }
  key(url) { return crypto.createHash('sha256').update(url).digest('hex'); }
  #drop(k) { const e = this.entries.get(k); if (!e) return; this.entries.delete(k); this.size -= e.size; rm(e.file, { force: true }).catch(() => {}); }

  async get(url) {
    const k = this.key(url), e = this.entries.get(k);
    if (!e) return null;
    if (this.now() > e.expires) { this.#drop(k); return null; }
    const data = await readFile(e.file).catch(() => null);
    if (!data) { this.#drop(k); return null; }
    e.used = this.now();
    return data;
  }

  async put(url, data) {
    if (!this.max || data.length > this.max / 4) return false; // ملف ضخم جداً ما يستاهل يزاحم الباقي
    await this.#init();
    const k = this.key(url);
    this.#drop(k);
    /* إخلاء الأقدم استخداماً (LRU) لحد ما يصير فيه مكان */
    const byAge = [...this.entries].sort((a, b) => a[1].used - b[1].used);
    while (this.size + data.length > this.max && byAge.length) this.#drop(byAge.shift()[0]);
    /* القرص صغير (مثل Render)؟ لا نخزّن إذا راح يبقى أقل من المساحة المحجوزة للتوقيع */
    const free = await this.freeBytes(this.dir).catch(() => 0);
    if (free - data.length < this.reserve) return false;
    const file = path.join(this.dir, k + '.ipa');
    try { await writeFile(file, data); } catch { await rm(file, { force: true }).catch(() => {}); return false; }
    this.entries.set(k, { file, size: data.length, used: this.now(), expires: this.now() + this.ttl });
    this.size += data.length;
    return true;
  }

  stats() { return { files: this.entries.size, bytes: this.size }; }
}
