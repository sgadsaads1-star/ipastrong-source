/* IPA Strong — حقن وإزالة dylib داخل IPA بالمتصفح (بدون رفع أي ملف لأي سيرفر).
   الإزالة: تشيل أمر التحميل من الملف التنفيذي (كل المعماريات) وتحذف الملف من Frameworks.
   نفس منطق tools/inject/ipa_inject.py:
   - يضيف LC_LOAD_WEAK_DYLIB للملف التنفيذي الرئيسي (كل المعماريات).
   - ينسخ الـ dylib إلى Payload/<App>.app/Frameworks/.
   - بقية الملفات تُنسخ كقطع من الملف الأصلي (Blob.slice) بدون فك أو إعادة ضغط،
     فالذاكرة المستخدمة تقريباً بحجم الملف التنفيذي فقط. */
(function (root) {
  'use strict';
  const U32 = 0xFFFFFFFF;
  const LC_LOAD_WEAK_DYLIB = 0x80000018;
  const DYLIB_CMDS = new Set([0xC, 0x80000018, 0x8000001F, 0x20, 0x80000023]);
  const ZEROFILL = new Set([0x1, 0xC, 0x12]);
  const enc = new TextEncoder();

  class InjectError extends Error {}

  /* ------------------------------------------------ CRC32 */
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256 * 8);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
    for (let n = 0; n < 256; n++) for (let k = 1; k < 8; k++) t[k * 256 + n] = (t[(k - 1) * 256 + n] >>> 8) ^ t[t[(k - 1) * 256 + n] & 0xFF];
    return t;
  })();
  function crc32(data) {
    let c = 0xFFFFFFFF, i = 0;
    const n = data.length, t = CRC_TABLE;
    for (; i + 8 <= n; i += 8) {
      c ^= data[i] | (data[i + 1] << 8) | (data[i + 2] << 16) | (data[i + 3] << 24);
      c = t[1792 + (c & 0xFF)] ^ t[1536 + ((c >>> 8) & 0xFF)] ^ t[1280 + ((c >>> 16) & 0xFF)] ^ t[1024 + (c >>> 24)] ^
          t[768 + data[i + 4]] ^ t[512 + data[i + 5]] ^ t[256 + data[i + 6]] ^ t[data[i + 7]];
    }
    for (; i < n; i++) c = t[(c ^ data[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  /* ------------------------------------------------ streams */
  async function streamToBytes(stream) {
    const chunks = []; let len = 0;
    const reader = stream.getReader();
    for (;;) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); len += value.length; }
    const out = new Uint8Array(len); let p = 0;
    for (const c of chunks) { out.set(c, p); p += c.length; }
    return out;
  }
  const inflate = blob => streamToBytes(blob.stream().pipeThrough(new DecompressionStream('deflate-raw')));
  const deflate = bytes => new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'))).blob();
  const bytesOf = async blob => new Uint8Array(await blob.arrayBuffer());

  /* ------------------------------------------------ Mach-O */
  function patchSlice(buf, dv, off, end, loadPath) {
    const magic = dv.getUint32(off, true);
    let is64, hdr;
    if (magic === 0xFEEDFACF) { is64 = true; hdr = 32; }
    else if (magic === 0xFEEDFACE) { is64 = false; hdr = 28; }
    else throw new InjectError('الملف التنفيذي ليس Mach-O مدعوم');
    const ncmds = dv.getUint32(off + 16, true), sizeofcmds = dv.getUint32(off + 20, true);
    let p = off + hdr, minData = end - off;
    for (let i = 0; i < ncmds; i++) {
      const cmd = dv.getUint32(p, true), cmdsize = dv.getUint32(p + 4, true);
      if (cmdsize < 8 || p + cmdsize > end) throw new InjectError('أوامر التحميل تالفة');
      if (DYLIB_CMDS.has(cmd)) {
        const nameOff = dv.getUint32(p + 8, true);
        let q = p + nameOff, s = '';
        while (q < p + cmdsize && buf[q]) s += String.fromCharCode(buf[q++]);
        if (s === loadPath) return false;
      } else if (cmd === 0x21 || cmd === 0x2C) {
        if (dv.getUint32(p + 16, true) !== 0) throw new InjectError('التطبيق مشفّر (من الآب ستور مباشرة) ولازم يكون مفكوك التشفير');
      } else if (cmd === 0x1 || cmd === 0x19) {
        let fileoff, filesize, nsects, sp, ssize, sOff, sFlags, sizeAt;
        if (is64) {
          fileoff = Number(dv.getBigUint64(p + 40, true)); filesize = Number(dv.getBigUint64(p + 48, true));
          nsects = dv.getUint32(p + 64, true); sp = p + 72; ssize = 80; sOff = 48; sFlags = 64; sizeAt = 40;
        } else {
          fileoff = dv.getUint32(p + 32, true); filesize = dv.getUint32(p + 36, true);
          nsects = dv.getUint32(p + 48, true); sp = p + 56; ssize = 68; sOff = 40; sFlags = 56; sizeAt = 36;
        }
        if (fileoff > 0 && filesize > 0) minData = Math.min(minData, fileoff);
        for (let j = 0; j < nsects; j++) {
          const q = sp + j * ssize;
          const so = dv.getUint32(q + sOff, true), fl = dv.getUint32(q + sFlags, true);
          const sz = is64 ? Number(dv.getBigUint64(q + sizeAt, true)) : dv.getUint32(q + sizeAt, true);
          if (so && sz && !ZEROFILL.has(fl & 0xFF)) minData = Math.min(minData, so);
        }
      }
      p += cmdsize;
    }
    const name = enc.encode(loadPath + '\0');
    const align = is64 ? 8 : 4;
    const cmdsize = Math.ceil((24 + name.length) / align) * align;
    const start = off + hdr + sizeofcmds;
    if (hdr + sizeofcmds + cmdsize > minData) throw new InjectError('ما اكو مساحة كافية بالملف التنفيذي لإضافة الـ dylib');
    for (let i = start; i < start + cmdsize; i++) if (buf[i]) throw new InjectError('المساحة بعد أوامر التحميل غير فارغة');
    dv.setUint32(start, LC_LOAD_WEAK_DYLIB, true); dv.setUint32(start + 4, cmdsize, true);
    dv.setUint32(start + 8, 24, true); dv.setUint32(start + 12, 2, true);
    dv.setUint32(start + 16, 0x10000, true); dv.setUint32(start + 20, 0x10000, true);
    buf.set(name, start + 24);
    dv.setUint32(off + 16, ncmds + 1, true); dv.setUint32(off + 20, sizeofcmds + cmdsize, true);
    return true;
  }

  function patchMachO(buf, loadPath) {
    const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    if (buf.length < 32) throw new InjectError('الملف التنفيذي صغير جداً');
    const magic = dv.getUint32(0, false);
    if (magic === 0xCAFEBABE || magic === 0xCAFEBABF) {
      const n = dv.getUint32(4, false);
      if (n > 32) throw new InjectError('ملف fat غير صالح');
      let changed = false;
      for (let i = 0; i < n; i++) {
        let off, size;
        if (magic === 0xCAFEBABE) { off = dv.getUint32(8 + i * 20 + 8, false); size = dv.getUint32(8 + i * 20 + 12, false); }
        else { off = Number(dv.getBigUint64(8 + i * 32 + 8, false)); size = Number(dv.getBigUint64(8 + i * 32 + 16, false)); }
        if (off + size > buf.length) throw new InjectError('ملف fat تالف');
        changed = patchSlice(buf, dv, off, off + size, loadPath) || changed;
      }
      return changed;
    }
    return patchSlice(buf, dv, 0, buf.length, loadPath);
  }

  /* حذف أوامر تحميل dylib (حسب اسم الملف) من slice واحد. يرجع المسارات المحذوفة. */
  function removeFromSlice(buf, dv, off, end, names) {
    const magic = dv.getUint32(off, true);
    if (magic !== 0xFEEDFACF && magic !== 0xFEEDFACE) throw new InjectError('الملف التنفيذي ليس Mach-O مدعوم');
    const hdr = magic === 0xFEEDFACF ? 32 : 28;
    const ncmds = dv.getUint32(off + 16, true), sizeofcmds = dv.getUint32(off + 20, true);
    const start = off + hdr, keep = [], removed = [];
    let p = start;
    for (let i = 0; i < ncmds; i++) {
      const cmd = dv.getUint32(p, true), cmdsize = dv.getUint32(p + 4, true);
      if (cmdsize < 8 || p + cmdsize > end) throw new InjectError('أوامر التحميل تالفة');
      if (DYLIB_CMDS.has(cmd) && cmd !== 0x20) {
        const path = cmdString(buf, dv, p, cmdsize);
        if (names.has(baseName(path))) { removed.push(path); p += cmdsize; continue; }
      }
      keep.push(buf.slice(p, p + cmdsize)); p += cmdsize;
    }
    if (removed.length) {
      const blob = concat(keep);
      buf.set(blob, start); buf.fill(0, start + blob.length, start + sizeofcmds);
      dv.setUint32(off + 16, keep.length, true); dv.setUint32(off + 20, blob.length, true);
    }
    return removed;
  }

  function cmdString(buf, dv, p, cmdsize) {
    let q = p + dv.getUint32(p + 8, true), s = '';
    while (q < p + cmdsize && buf[q]) s += String.fromCharCode(buf[q++]);
    return s;
  }
  const baseName = path => path.slice(path.lastIndexOf('/') + 1);

  /* كل slices الملف (fat أو عادي) */
  function slices(buf) {
    const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    if (buf.length < 32) throw new InjectError('الملف التنفيذي صغير جداً');
    const magic = dv.getUint32(0, false), out = [];
    if (magic === 0xCAFEBABE || magic === 0xCAFEBABF) {
      const n = dv.getUint32(4, false);
      if (n > 32) throw new InjectError('ملف fat غير صالح');
      for (let i = 0; i < n; i++) {
        let off, size;
        if (magic === 0xCAFEBABE) { off = dv.getUint32(8 + i * 20 + 8, false); size = dv.getUint32(8 + i * 20 + 12, false); }
        else { off = Number(dv.getBigUint64(8 + i * 32 + 8, false)); size = Number(dv.getBigUint64(8 + i * 32 + 16, false)); }
        if (off + size > buf.length) throw new InjectError('ملف fat تالف');
        out.push([off, off + size]);
      }
    } else out.push([0, buf.length]);
    return { dv, list: out };
  }

  function removeDylibLoads(buf, names) {
    const { dv, list } = slices(buf), removed = new Set();
    for (const [a, b] of list) for (const r of removeFromSlice(buf, dv, a, b, names)) removed.add(r);
    return [...removed];
  }

  /* أوامر التحميل غير النظامية: [{path, weak}] */
  function dylibLoads(buf) {
    const { dv, list } = slices(buf), seen = new Map();
    for (const [off, end] of list) {
      const magic = dv.getUint32(off, true);
      if (magic !== 0xFEEDFACF && magic !== 0xFEEDFACE) continue;
      const ncmds = dv.getUint32(off + 16, true);
      let p = off + (magic === 0xFEEDFACF ? 32 : 28);
      for (let i = 0; i < ncmds && p + 8 <= end; i++) {
        const cmd = dv.getUint32(p, true), cmdsize = dv.getUint32(p + 4, true);
        if (cmdsize < 8) break;
        if (DYLIB_CMDS.has(cmd) && cmd !== 0x20) {
          const path = cmdString(buf, dv, p, cmdsize);
          if (!path.startsWith('/usr/lib/') && !path.startsWith('/System/'))
            seen.set(path, (seen.get(path) || false) || cmd === LC_LOAD_WEAK_DYLIB);
        }
        p += cmdsize;
      }
    }
    return [...seen].map(([path, weak]) => ({ path, weak }));
  }

  function isMachO(bytes) {
    if (bytes.length < 4) return false;
    const dv = new DataView(bytes.buffer, bytes.byteOffset, 4);
    return [0xFEEDFACF, 0xFEEDFACE].includes(dv.getUint32(0, true)) || [0xCAFEBABE, 0xCAFEBABF].includes(dv.getUint32(0, false));
  }

  /* ------------------------------------------------ ZIP */
  async function readCentral(file) {
    const tailLen = Math.min(file.size, 65557);
    const tailStart = file.size - tailLen;
    const tail = await bytesOf(file.slice(tailStart));
    const tdv = new DataView(tail.buffer);
    let pos = -1;
    for (let i = tail.length - 22; i >= 0; i--) if (tdv.getUint32(i, true) === 0x06054b50) { pos = i; break; }
    if (pos < 0) throw new InjectError('الملف ليس IPA صالح');
    let count = tdv.getUint16(pos + 10, true), cdSize = tdv.getUint32(pos + 12, true), cdOff = tdv.getUint32(pos + 16, true);
    if (count === 0xFFFF || cdSize === U32 || cdOff === U32) {
      let loc = -1;
      for (let i = pos - 20; i >= 0; i--) if (tdv.getUint32(i, true) === 0x07064b50) { loc = i; break; }
      if (loc < 0) throw new InjectError('zip64 locator مفقود');
      const z64 = Number(tdv.getBigUint64(loc + 8, true));
      const rec = new DataView((await bytesOf(file.slice(z64, z64 + 56))).buffer);
      if (rec.getUint32(0, true) !== 0x06064b50) throw new InjectError('zip64 EOCD تالف');
      count = Number(rec.getBigUint64(32, true)); cdSize = Number(rec.getBigUint64(40, true)); cdOff = Number(rec.getBigUint64(48, true));
    }
    const cd = await bytesOf(file.slice(cdOff, cdOff + cdSize));
    const dv = new DataView(cd.buffer);
    const entries = []; let p = 0;
    const dec = new TextDecoder();
    for (let i = 0; i < count; i++) {
      if (dv.getUint32(p, true) !== 0x02014b50) throw new InjectError('central directory تالف');
      const e = {
        made: dv.getUint16(p + 4, true), need: dv.getUint16(p + 6, true), flags: dv.getUint16(p + 8, true),
        method: dv.getUint16(p + 10, true), mtime: dv.getUint16(p + 12, true), mdate: dv.getUint16(p + 14, true),
        crc: dv.getUint32(p + 16, true), csize: dv.getUint32(p + 20, true), usize: dv.getUint32(p + 24, true),
        iattr: dv.getUint16(p + 36, true), eattr: dv.getUint32(p + 38, true), offset: dv.getUint32(p + 42, true),
      };
      const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
      e.rawName = cd.slice(p + 46, p + 46 + nlen);
      e.extra = cd.slice(p + 46 + nlen, p + 46 + nlen + xlen);
      e.comment = cd.slice(p + 46 + nlen + xlen, p + 46 + nlen + xlen + clen);
      e.name = dec.decode(e.rawName);
      const want = [e.usize === U32, e.csize === U32, e.offset === U32];
      if (want.some(Boolean)) {
        const x = new DataView(e.extra.buffer, e.extra.byteOffset, e.extra.byteLength);
        let j = 0, found = false;
        while (j + 4 <= e.extra.length) {
          const tag = x.getUint16(j, true), size = x.getUint16(j + 2, true);
          if (tag === 1) {
            let k = j + 4;
            if (want[0]) { e.usize = Number(x.getBigUint64(k, true)); k += 8; }
            if (want[1]) { e.csize = Number(x.getBigUint64(k, true)); k += 8; }
            if (want[2]) { e.offset = Number(x.getBigUint64(k, true)); k += 8; }
            found = true; break;
          }
          j += 4 + size;
        }
        if (!found) throw new InjectError('zip64 extra مفقود');
      }
      entries.push(e);
      p += 46 + nlen + xlen + clen;
    }
    const ordered = [...entries].sort((a, b) => a.offset - b.offset);
    ordered.forEach((e, i) => { e.end = i + 1 < ordered.length ? ordered[i + 1].offset : cdOff; });
    return entries;
  }

  async function readEntry(file, e) {
    const h = new DataView(await file.slice(e.offset, e.offset + 30).arrayBuffer());
    if (h.getUint32(0, true) !== 0x04034b50) throw new InjectError('local header تالف');
    const start = e.offset + 30 + h.getUint16(26, true) + h.getUint16(28, true);
    const blob = file.slice(start, start + e.csize);
    if (e.method === 0) return bytesOf(blob);
    if (e.method === 8) return inflate(blob);
    throw new InjectError('طريقة ضغط غير مدعومة: ' + e.method);
  }

  function stripZip64(extra) {
    const out = []; const x = new DataView(extra.buffer, extra.byteOffset, extra.byteLength); let j = 0;
    while (j + 4 <= extra.length) {
      const tag = x.getUint16(j, true), size = x.getUint16(j + 2, true);
      if (tag !== 1) out.push(extra.slice(j, j + 4 + size));
      j += 4 + size;
    }
    return concat(out);
  }
  function concat(arrs) {
    const n = arrs.reduce((a, b) => a + b.length, 0), out = new Uint8Array(n); let p = 0;
    for (const a of arrs) { out.set(a, p); p += a.length; }
    return out;
  }
  function localHeader(e) {
    const b = new Uint8Array(30 + e.rawName.length), dv = new DataView(b.buffer);
    dv.setUint32(0, 0x04034b50, true); dv.setUint16(4, e.need, true); dv.setUint16(6, e.flags, true);
    dv.setUint16(8, e.method, true); dv.setUint16(10, e.mtime, true); dv.setUint16(12, e.mdate, true);
    dv.setUint32(14, e.crc, true); dv.setUint32(18, e.csize, true); dv.setUint32(22, e.usize, true);
    dv.setUint16(26, e.rawName.length, true); dv.setUint16(28, 0, true);
    b.set(e.rawName, 30);
    return b;
  }
  function centralRecord(e, offset) {
    let extra = stripZip64(e.extra);
    const z = []; let usize = e.usize, csize = e.csize, off = offset;
    const q = v => { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(v), true); return b; };
    if (e.usize >= U32) { z.push(q(e.usize)); usize = U32; }
    if (e.csize >= U32) { z.push(q(e.csize)); csize = U32; }
    if (offset >= U32) { z.push(q(offset)); off = U32; }
    if (z.length) {
      const body = concat(z), head = new Uint8Array(4); const hv = new DataView(head.buffer);
      hv.setUint16(0, 1, true); hv.setUint16(2, body.length, true);
      extra = concat([head, body, extra]);
    }
    const b = new Uint8Array(46 + e.rawName.length + extra.length + e.comment.length), dv = new DataView(b.buffer);
    dv.setUint32(0, 0x02014b50, true); dv.setUint16(4, e.made, true); dv.setUint16(6, z.length ? Math.max(e.need, 45) : e.need, true);
    dv.setUint16(8, e.flags, true); dv.setUint16(10, e.method, true); dv.setUint16(12, e.mtime, true); dv.setUint16(14, e.mdate, true);
    dv.setUint32(16, e.crc, true); dv.setUint32(20, csize, true); dv.setUint32(24, usize, true);
    dv.setUint16(28, e.rawName.length, true); dv.setUint16(30, extra.length, true); dv.setUint16(32, e.comment.length, true);
    dv.setUint16(34, 0, true); dv.setUint16(36, e.iattr, true); dv.setUint32(38, e.eattr >>> 0, true); dv.setUint32(42, off, true);
    b.set(e.rawName, 46); b.set(extra, 46 + e.rawName.length); b.set(e.comment, 46 + e.rawName.length + extra.length);
    return b;
  }
  function dosTime(d = new Date()) {
    return [(d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()];
  }
  async function newEntry(name, data, eattr, like) {
    const rawName = enc.encode(name);
    const blob = await deflate(data);
    const [t, d] = like ? [like.mtime, like.mdate] : dosTime();
    if (blob.size >= U32 || data.length >= U32) throw new InjectError('ملف أكبر من 4GB داخل الـ IPA غير مدعوم');
    return {
      e: { name, rawName, made: like ? like.made : (3 << 8) | 20, need: 20, flags: /^[\x00-\x7f]*$/.test(name) ? 0 : 0x800,
           method: 8, mtime: t, mdate: d, crc: crc32(data), csize: blob.size, usize: data.length, iattr: 0, eattr,
           extra: new Uint8Array(0), comment: like ? like.comment : new Uint8Array(0) },
      blob,
    };
  }

  /* ------------------------------------------------ plist (XML أو binary) */
  function parsePlist(bytes) {
    const head = new TextDecoder().decode(bytes.slice(0, 8));
    if (head === 'bplist00') return parseBplist(bytes);
    const text = new TextDecoder().decode(bytes);
    const out = {};
    const re = /<key>([^<]*)<\/key>\s*<string>([^<]*)<\/string>/g; let m;
    while ((m = re.exec(text))) out[m[1]] = m[2].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
    return out;
  }
  function parseBplist(b) {
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength), n = b.length;
    const offSize = b[n - 26], refSize = b[n - 25];
    const num = Number(dv.getBigUint64(n - 24, false)), top = Number(dv.getBigUint64(n - 16, false));
    const table = Number(dv.getBigUint64(n - 8, false));
    const readN = (p, s) => { let v = 0; for (let i = 0; i < s; i++) v = v * 256 + b[p + i]; return v; };
    const offsetOf = i => readN(table + i * offSize, offSize);
    const lenAt = (p, info) => {
      if (info !== 0xF) return [info, p + 1];
      const s = 1 << (b[p + 1] & 0xF);
      return [readN(p + 2, s), p + 2 + s];
    };
    const obj = (i, depth = 0) => {
      if (i >= num || depth > 4) return null;
      const p = offsetOf(i), t = b[p] >> 4, info = b[p] & 0xF;
      if (t === 0x0) return info === 9 ? true : info === 8 ? false : null;
      if (t === 0x1) return readN(p + 1, 1 << info);
      if (t === 0x5) { const [l, s] = lenAt(p, info); return new TextDecoder('latin1').decode(b.slice(s, s + l)); }
      if (t === 0x6) { const [l, s] = lenAt(p, info); let r = ''; for (let k = 0; k < l; k++) r += String.fromCharCode(dv.getUint16(s + k * 2, false)); return r; }
      if (t === 0xD) {
        const [l, s] = lenAt(p, info); const o = {};
        for (let k = 0; k < l; k++) {
          const key = obj(readN(s + k * refSize, refSize), depth + 1);
          if (typeof key === 'string') o[key] = obj(readN(s + (l + k) * refSize, refSize), depth + 1);
        }
        return o;
      }
      return null;
    };
    return obj(top) || {};
  }

  /* ------------------------------------------------ IPA */
  const APP_PLIST = /^Payload\/([^/]+\.app)\/Info\.plist$/;

  /** file: Blob/File للـ IPA. dylibs: [{name, bytes}]. onStep: (نص) => void
   *  يرجع {blob, info} — blob هو الـ IPA الجديد (غير موقّع). */
  function needStreams() {
    if (typeof DecompressionStream === 'undefined' || typeof CompressionStream === 'undefined')
      throw new InjectError('المتصفح قديم: حدّث iOS إلى 16.4 أو أحدث');
  }

  async function openApp(file) {
    const entries = await readCentral(file);
    const plistEntry = entries.find(e => APP_PLIST.test(e.name));
    if (!plistEntry) throw new InjectError('ما لكيت Payload/*.app/Info.plist — الملف مو IPA');
    const appDir = 'Payload/' + APP_PLIST.exec(plistEntry.name)[1];
    const info = parsePlist(await readEntry(file, plistEntry));
    const exeEntry = entries.find(e => e.name === appDir + '/' + info.CFBundleExecutable);
    if (!info.CFBundleExecutable || !exeEntry) throw new InjectError('ما لكيت الملف التنفيذي للتطبيق');
    return { entries, appDir, info, exeEntry };
  }

  // مكتبات حقن/هوكات معروفة، ورسائل ترحيب متاجر ثانية
  const TWEAK_LIBS = /^(lib)?(substrate|cydiasubstrate|substitute|ellekit|libhooker|blackjack|fishhook)\b|^libsubstrate|^CydiaSubstrate/i;
  const OWN = new Set(['IPAStrongWelcome.dylib']);

  /** يفحص الـ IPA ويرجع الدايلبات اللي داخل Frameworks:
   *  [{name, size, linked, weak, usedBy, links, suspect, own, reason}] */
  async function scanIPA(file, onStep = () => {}) {
    needStreams();
    onStep('قراءة محتويات الـ IPA…');
    const { entries, appDir, info, exeEntry } = await openApp(file);
    const exe = await readEntry(file, exeEntry);
    const loads = dylibLoads(exe);
    const fw = appDir + '/Frameworks/';
    const files = entries.filter(e => e.name.startsWith(fw) && e.name.endsWith('.dylib') && !e.name.slice(fw.length).includes('/'));
    const out = [];
    for (const e of files) {
      const name = e.name.slice(fw.length);
      const load = loads.find(l => baseName(l.path) === name);
      let deps = [], links = [];
      if (e.usize <= 30 * 1048576) {
        onStep('فحص ' + name + '…');
        const bytes = await readEntry(file, e);
        try { deps = dylibLoads(bytes).map(l => baseName(l.path)); } catch { deps = []; }
        links = findLinks(bytes);
      }
      out.push({ name, size: e.usize, linked: !!load, weak: !!(load && load.weak), loadPath: load ? load.path : '', deps, links });
    }
    for (const d of out) {
      d.usedBy = out.filter(o => o.deps.includes(d.name)).map(o => o.name);
      d.own = OWN.has(d.name);
      d.swift = /^libswift/i.test(d.name);
    }
    // مشبوه: محقون كـ weak، أو مكتبة هوكات، أو رابط تلكرام، أو ما يستعمله غير دايلب مشبوه
    for (const d of out) {
      if (d.own || d.swift) continue;
      if (d.weak) { d.suspect = true; d.reason = 'محقون (weak) بالملف التنفيذي'; }
      else if (d.links.length) { d.suspect = true; d.reason = 'بيه رابط ' + d.links[0]; }
      else if (TWEAK_LIBS.test(d.name)) { d.suspect = true; d.reason = 'مكتبة حقن/هوكات'; }
    }
    for (const d of out) {
      if (!d.suspect && !d.own && !d.swift && !d.linked && d.usedBy.length && d.usedBy.every(n => (out.find(o => o.name === n) || {}).suspect)) {
        d.suspect = true; d.reason = 'يحتاجه ' + d.usedBy.join('، ') + ' بس';
      }
    }
    return { info: appInfo(info, appDir), dylibs: out };
  }

  function findLinks(bytes) {
    const text = new TextDecoder('latin1').decode(bytes), found = new Set();
    const re = /https?:\/\/t\.me\/[A-Za-z0-9_+\/]{3,40}|@[A-Za-z0-9_]{4,32} - Telegram/g; let m;
    while ((m = re.exec(text)) && found.size < 5) found.add(m[0].replace(/ - Telegram$/, ''));
    return [...found];
  }

  function appInfo(info, appDir) {
    return { name: info.CFBundleDisplayName || info.CFBundleName || appDir.slice(8, -4), bundleId: info.CFBundleIdentifier,
             version: info.CFBundleShortVersionString };
  }

  /** حقن فقط (نفس السابق) */
  async function injectIPA(file, dylibs, onStep = () => {}) {
    if (!dylibs.length) throw new InjectError('اختار dylib واحد على الأقل');
    return processIPA(file, { inject: dylibs }, onStep);
  }

  /** إزالة فقط: names = أسماء ملفات الدايلب */
  async function removeIPA(file, names, onStep = () => {}) {
    return processIPA(file, { remove: names }, onStep);
  }

  /** opts: {inject: [{name, bytes}], remove: [names]} — يشيل أولاً بعدين يحقن */
  async function processIPA(file, opts, onStep = () => {}) {
    needStreams();
    const dylibs = opts.inject || [];
    const remove = new Set((opts.remove || []).filter(n => !dylibs.some(d => d.name === n)));
    if (!dylibs.length && !remove.size) throw new InjectError('اختار شي تحقنه أو تشيله');
    for (const n of remove) if (!/^[A-Za-z0-9._+-]{1,100}\.dylib$/.test(n)) throw new InjectError('اسم غير صالح: ' + n);
    for (const d of dylibs) {
      if (!/^[A-Za-z0-9._+-]{1,100}\.dylib$/.test(d.name)) throw new InjectError('اسم الـ dylib غير صالح: ' + d.name);
      if (!isMachO(d.bytes)) throw new InjectError('الملف ' + d.name + ' مو dylib (Mach-O)');
    }
    onStep('قراءة محتويات الـ IPA…');
    const { entries, appDir, info, exeEntry } = await openApp(file);

    onStep('فك الملف التنفيذي…');
    const exe = await readEntry(file, exeEntry);
    let removedLoads = [];
    if (remove.size) { onStep('إزالة الـ dylib من الملف التنفيذي…'); removedLoads = removeDylibLoads(exe, remove); }
    const dropNames = new Set([...remove].map(n => appDir + '/Frameworks/' + n));
    const removedFiles = entries.filter(e => dropNames.has(e.name)).map(e => e.name.slice(appDir.length + 12));
    if (remove.size && !removedLoads.length && !removedFiles.length) throw new InjectError('ما لكيت الدايلب المختار داخل التطبيق');
    if (dylibs.length) onStep('إضافة الـ dylib للملف التنفيذي…');
    const injected = [];
    for (const d of dylibs) {
      const changed = patchMachO(exe, '@executable_path/Frameworks/' + d.name);
      injected.push({ name: d.name, alreadyInjected: !changed });
    }
    onStep('ضغط الملف التنفيذي…');
    const newExe = await newEntry(exeEntry.name, exe, exeEntry.eattr, exeEntry);
    const dyNames = new Set(dylibs.map(d => appDir + '/Frameworks/' + d.name));
    const dyEntries = [];
    for (const d of dylibs) dyEntries.push(await newEntry(appDir + '/Frameworks/' + d.name, d.bytes, (0o100755 << 16) >>> 0));

    onStep('تجهيز الملف الجديد…');
    const parts = [], written = [];
    let pos = 0;
    for (const e of [...entries].sort((a, b) => a.offset - b.offset)) {
      if (dyNames.has(e.name) || dropNames.has(e.name)) continue;
      if (e === exeEntry) {
        const h = localHeader(newExe.e); parts.push(h, newExe.blob);
        written.push([newExe.e, pos]); pos += h.length + newExe.blob.size;
      } else {
        parts.push(file.slice(e.offset, e.end));
        written.push([e, pos]); pos += e.end - e.offset;
      }
    }
    for (const d of dyEntries) {
      const h = localHeader(d.e); parts.push(h, d.blob);
      written.push([d.e, pos]); pos += h.length + d.blob.size;
    }
    const cdOff = pos; let cdSize = 0;
    for (const [e, o] of written) { const r = centralRecord(e, o); parts.push(r); cdSize += r.length; }
    const n = written.length;
    if (n >= 0xFFFF || cdOff >= U32 || cdSize >= U32) {
      const z = new Uint8Array(56 + 20), dv = new DataView(z.buffer);
      dv.setUint32(0, 0x06064b50, true); dv.setBigUint64(4, 44n, true); dv.setUint16(12, 45, true); dv.setUint16(14, 45, true);
      dv.setBigUint64(24, BigInt(n), true); dv.setBigUint64(32, BigInt(n), true); dv.setBigUint64(40, BigInt(cdSize), true); dv.setBigUint64(48, BigInt(cdOff), true);
      dv.setUint32(56, 0x07064b50, true); dv.setBigUint64(64, BigInt(cdOff + cdSize), true); dv.setUint32(72, 1, true);
      parts.push(z);
    }
    const end = new Uint8Array(22), ev = new DataView(end.buffer);
    const big = n >= 0xFFFF || cdOff >= U32 || cdSize >= U32;
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, big ? 0xFFFF : n, true); ev.setUint16(10, big ? 0xFFFF : n, true);
    ev.setUint32(12, big ? U32 : cdSize, true); ev.setUint32(16, big ? U32 : cdOff, true);
    parts.push(end);
    return {
      blob: new Blob(parts, { type: 'application/octet-stream' }),
      info: Object.assign(appInfo(info, appDir), { injected, removed: { loads: removedLoads, files: removedFiles } }),
    };
  }

  const api = { injectIPA, removeIPA, processIPA, scanIPA, patchMachO, removeDylibLoads, dylibLoads, crc32, parsePlist, InjectError };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.IPAInject = api;
})(typeof self !== 'undefined' ? self : this);
