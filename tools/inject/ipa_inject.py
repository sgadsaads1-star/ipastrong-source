#!/usr/bin/env python3
"""حقن dylib داخل ملف IPA (مكتبة بايثون القياسية فقط).

    python3 tools/inject/ipa_inject.py in.ipa IPAStrongWelcome.dylib out.ipa

- ينسخ الـ dylib إلى Payload/<App>.app/Frameworks/<name>.dylib
- يضيف أمر تحميل LC_LOAD_WEAK_DYLIB للملف التنفيذي الرئيسي (كل المعماريات داخل الملف).
  weak يعني: إذا انشال الـ dylib لأي سبب، التطبيق يبقى يشتغل وما يكرش.
- بقية ملفات الـ IPA تُنسخ كما هي بايتاتها المضغوطة بدون إعادة ضغط، فالعملية سريعة حتى للملفات الكبيرة.
- الناتج غير موقّع: يتوقّع بعدها بأي برنامج توقيع (ESign, Feather, zsign...) كالعادة.
- إذا التطبيق محقون مسبقاً بنفس الـ dylib، يُستبدل الملف فقط ولا يتكرر أمر التحميل.
"""
import argparse
import hashlib
import os
import plistlib
import re
import shutil
import struct
import sys
import time
import zlib

LC_SEGMENT, LC_SEGMENT_64 = 0x1, 0x19
LC_LOAD_DYLIB = 0xC
LC_LOAD_WEAK_DYLIB = 0x80000018
DYLIB_CMDS = {0xC, 0x80000018, 0x8000001F, 0x20, 0x80000023}
LC_ENCRYPTION_INFO, LC_ENCRYPTION_INFO_64 = 0x21, 0x2C
ZEROFILL_TYPES = {0x1, 0xC, 0x12}
U32 = 0xFFFFFFFF


class InjectError(Exception):
    """سبب واضح لعدم إمكانية الحقن (مشفّر، لا مساحة، ليس IPA...)."""


# ---------------------------------------------------------------- Mach-O

def _patch_slice(buf, off, end, load_path, weak=True):
    magic = struct.unpack_from('<I', buf, off)[0]
    if magic == 0xFEEDFACF:
        is64, hdr = True, 32
    elif magic == 0xFEEDFACE:
        is64, hdr = False, 28
    else:
        raise InjectError('الملف التنفيذي ليس Mach-O مدعوم')
    ncmds, sizeofcmds = struct.unpack_from('<II', buf, off + 16)
    p = off + hdr
    min_data = end - off
    for _ in range(ncmds):
        cmd, cmdsize = struct.unpack_from('<II', buf, p)
        if cmdsize < 8 or p + cmdsize > end:
            raise InjectError('أوامر التحميل تالفة')
        if cmd in DYLIB_CMDS:
            name_off = struct.unpack_from('<I', buf, p + 8)[0]
            name = bytes(buf[p + name_off:p + cmdsize]).split(b'\0', 1)[0].decode('utf-8', 'replace')
            if name == load_path:
                return False  # محقون مسبقاً
        elif cmd in (LC_ENCRYPTION_INFO, LC_ENCRYPTION_INFO_64):
            if struct.unpack_from('<I', buf, p + 16)[0] != 0:
                raise InjectError('التطبيق مشفّر (من الآب ستور مباشرة) ولازم يكون مفكوك التشفير')
        elif cmd in (LC_SEGMENT, LC_SEGMENT_64):
            if is64:
                fileoff, filesize = struct.unpack_from('<QQ', buf, p + 40)
                nsects = struct.unpack_from('<I', buf, p + 64)[0]
                sp, ssize, s_off, s_flags, s_size = p + 72, 80, 48, 64, (40, '<Q')
            else:
                fileoff, filesize = struct.unpack_from('<II', buf, p + 32)
                nsects = struct.unpack_from('<I', buf, p + 48)[0]
                sp, ssize, s_off, s_flags, s_size = p + 56, 68, 40, 56, (36, '<I')
            if fileoff > 0 and filesize > 0:
                min_data = min(min_data, fileoff)
            for i in range(nsects):
                q = sp + i * ssize
                sect_off = struct.unpack_from('<I', buf, q + s_off)[0]
                flags = struct.unpack_from('<I', buf, q + s_flags)[0]
                size = struct.unpack_from(s_size[1], buf, q + s_size[0])[0]
                if sect_off and size and (flags & 0xFF) not in ZEROFILL_TYPES:
                    min_data = min(min_data, sect_off)
        p += cmdsize
    name = load_path.encode() + b'\0'
    align = 8 if is64 else 4
    cmdsize = (24 + len(name) + align - 1) // align * align
    start = off + hdr + sizeofcmds
    if hdr + sizeofcmds + cmdsize > min_data:
        raise InjectError('ما اكو مساحة كافية بالملف التنفيذي لإضافة الـ dylib')
    if any(buf[start:start + cmdsize]):
        raise InjectError('المساحة بعد أوامر التحميل غير فارغة')
    cmd = LC_LOAD_WEAK_DYLIB if weak else LC_LOAD_DYLIB
    struct.pack_into('<IIIIII', buf, start, cmd, cmdsize, 24, 2, 0x10000, 0x10000)
    buf[start + 24:start + 24 + len(name)] = name
    struct.pack_into('<II', buf, off + 16, ncmds + 1, sizeofcmds + cmdsize)
    return True


def patch_macho(data, load_path, weak=True):
    """يرجع (bytes جديدة، هل تغيّر شي). يدعم thin و fat (32/64)."""
    buf = bytearray(data)
    if len(buf) < 32:
        raise InjectError('الملف التنفيذي صغير جداً')
    magic = struct.unpack_from('>I', buf, 0)[0]
    if magic in (0xCAFEBABE, 0xCAFEBABF):
        n = struct.unpack_from('>I', buf, 4)[0]
        if n > 32:
            raise InjectError('ملف fat غير صالح')
        changed = False
        for i in range(n):
            if magic == 0xCAFEBABE:
                off, size = struct.unpack_from('>II', buf, 8 + i * 20 + 8)
            else:
                off, size = struct.unpack_from('>QQ', buf, 8 + i * 32 + 8)
            if off + size > len(buf):
                raise InjectError('ملف fat تالف')
            changed |= _patch_slice(buf, off, off + size, load_path, weak)
        return bytes(buf), changed
    changed = _patch_slice(buf, 0, len(buf), load_path, weak)
    return bytes(buf), changed


# ---------------------------------------------------------------- ZIP

class Entry:
    __slots__ = ('name', 'raw_name', 'made', 'need', 'flags', 'method', 'mtime', 'mdate', 'crc',
                 'csize', 'usize', 'iattr', 'eattr', 'extra', 'comment', 'offset', 'end')


def _zip64_values(extra, want):
    """يقرأ حقول zip64 (0x0001) بالترتيب: usize, csize, offset."""
    i = 0
    while i + 4 <= len(extra):
        tag, size = struct.unpack_from('<HH', extra, i)
        if tag == 1:
            vals, j = [], i + 4
            for _ in range(want):
                vals.append(struct.unpack_from('<Q', extra, j)[0]); j += 8
            return vals
        i += 4 + size
    raise InjectError('zip64 extra مفقود')


def _strip_zip64(extra):
    out, i = b'', 0
    while i + 4 <= len(extra):
        tag, size = struct.unpack_from('<HH', extra, i)
        if tag != 1:
            out += extra[i:i + 4 + size]
        i += 4 + size
    return out


def read_central(f):
    f.seek(0, 2)
    total = f.tell()
    tail_len = min(total, 65557)
    f.seek(total - tail_len)
    tail = f.read()
    pos = tail.rfind(b'PK\x05\x06')
    if pos < 0:
        raise InjectError('الملف ليس IPA (zip) صالح')
    eocd = total - tail_len + pos
    _, _, _, count, cd_size, cd_off, _ = struct.unpack_from('<HHHHIIH', tail, pos + 4)
    if count == 0xFFFF or cd_size == U32 or cd_off == U32:
        loc = tail.rfind(b'PK\x06\x07', 0, pos)
        if loc < 0:
            raise InjectError('zip64 locator مفقود')
        z64 = struct.unpack_from('<Q', tail, loc + 8)[0]
        f.seek(z64)
        rec = f.read(56)
        if rec[:4] != b'PK\x06\x06':
            raise InjectError('zip64 EOCD تالف')
        count, cd_size, cd_off = struct.unpack_from('<QQQ', rec, 32)
    f.seek(cd_off)
    cd = f.read(cd_size)
    entries, p = [], 0
    for _ in range(count):
        if cd[p:p + 4] != b'PK\x01\x02':
            raise InjectError('central directory تالف')
        e = Entry()
        (e.made, e.need, e.flags, e.method, e.mtime, e.mdate, e.crc, e.csize, e.usize,
         nlen, xlen, clen, _, e.iattr, e.eattr, e.offset) = struct.unpack_from('<HHHHHHIIIHHHHHII', cd, p + 4)
        e.raw_name = cd[p + 46:p + 46 + nlen]
        e.extra = cd[p + 46 + nlen:p + 46 + nlen + xlen]
        e.comment = cd[p + 46 + nlen + xlen:p + 46 + nlen + xlen + clen]
        e.name = e.raw_name.decode('utf-8' if e.flags & 0x800 else 'cp437')
        want = [e.usize == U32, e.csize == U32, e.offset == U32]
        if any(want):
            vals = iter(_zip64_values(e.extra, sum(want)))
            if want[0]: e.usize = next(vals)
            if want[1]: e.csize = next(vals)
            if want[2]: e.offset = next(vals)
        entries.append(e)
        p += 46 + nlen + xlen + clen
    ordered = sorted(entries, key=lambda x: x.offset)
    for a, b in zip(ordered, ordered[1:] + [None]):
        a.end = b.offset if b else cd_off
    return entries, cd_off


def read_entry(f, e):
    f.seek(e.offset)
    h = f.read(30)
    if h[:4] != b'PK\x03\x04':
        raise InjectError('local header تالف')
    nlen, xlen = struct.unpack_from('<HH', h, 26)
    f.seek(e.offset + 30 + nlen + xlen)
    data = f.read(e.csize)
    if e.method == 0:
        return data
    if e.method == 8:
        return zlib.decompress(data, -15)
    raise InjectError(f'طريقة ضغط غير مدعومة: {e.method}')


def _dos_time(t=None):
    t = time.localtime(t)
    return (t.tm_hour << 11) | (t.tm_min << 5) | (t.tm_sec // 2), ((t.tm_year - 1980) << 9) | (t.tm_mon << 5) | t.tm_mday


def _new_entry(name, data, eattr, like=None):
    comp = zlib.compressobj(6, zlib.DEFLATED, -15)
    cdata = comp.compress(data) + comp.flush()
    e = Entry()
    e.name, e.raw_name = name, name.encode('utf-8')
    e.made = like.made if like else (3 << 8) | 20
    e.need, e.method = 20, 8
    e.flags = 0x800 if not e.raw_name.isascii() else 0
    e.mtime, e.mdate = (like.mtime, like.mdate) if like else _dos_time()
    e.crc, e.csize, e.usize = zlib.crc32(data) & U32, len(cdata), len(data)
    e.iattr, e.eattr = 0, eattr
    e.extra, e.comment = b'', like.comment if like else b''
    if e.csize >= U32 or e.usize >= U32:
        raise InjectError('ملف أكبر من 4GB داخل الـ IPA غير مدعوم')
    return e, cdata


def _local_header(e):
    return struct.pack('<4sHHHHHIIIHH', b'PK\x03\x04', e.need, e.flags, e.method, e.mtime, e.mdate,
                       e.crc, e.csize, e.usize, len(e.raw_name), 0) + e.raw_name


def _central_record(e, offset):
    extra = _strip_zip64(e.extra)
    z64 = b''
    usize, csize, off = e.usize, e.csize, offset
    if e.usize >= U32: z64 += struct.pack('<Q', e.usize); usize = U32
    if e.csize >= U32: z64 += struct.pack('<Q', e.csize); csize = U32
    if offset >= U32: z64 += struct.pack('<Q', offset); off = U32
    if z64:
        extra = struct.pack('<HH', 1, len(z64)) + z64 + extra
    need = max(e.need, 45) if z64 else e.need
    return struct.pack('<4sHHHHHHIIIHHHHHII', b'PK\x01\x02', e.made, need, e.flags, e.method, e.mtime, e.mdate,
                       e.crc, csize, usize, len(e.raw_name), len(extra), len(e.comment), 0, e.iattr, e.eattr,
                       off) + e.raw_name + extra + e.comment


def _copy_range(src, dst, start, end):
    src.seek(start)
    left = end - start
    while left > 0:
        chunk = src.read(min(left, 8 << 20))
        if not chunk:
            raise InjectError('الملف مقطوع')
        dst.write(chunk)
        left -= len(chunk)


# ---------------------------------------------------------------- IPA

APP_PLIST = re.compile(r'^Payload/([^/]+\.app)/Info\.plist$')


def find_app(entries, f):
    by_name = {e.name: e for e in entries}
    plists = [e for e in entries if APP_PLIST.match(e.name)]
    if not plists:
        raise InjectError('ما لكيت Payload/*.app/Info.plist — الملف مو IPA')
    info = plistlib.loads(read_entry(f, plists[0]))
    app_dir = 'Payload/' + APP_PLIST.match(plists[0].name).group(1)
    exe = info.get('CFBundleExecutable')
    if not exe or f'{app_dir}/{exe}' not in by_name:
        raise InjectError('ما لكيت الملف التنفيذي للتطبيق')
    return app_dir, by_name[f'{app_dir}/{exe}'], info


def inject(ipa_in, dylib_path, ipa_out, dylib_name=None, weak=True):
    dylib_name = dylib_name or os.path.basename(dylib_path)
    if not re.fullmatch(r'[A-Za-z0-9._+-]{1,100}\.dylib', dylib_name):
        raise InjectError('اسم الـ dylib لازم ينتهي بـ .dylib وبدون رموز غريبة')
    with open(dylib_path, 'rb') as fh:
        dylib = fh.read()
    if len(dylib) < 4 or struct.unpack_from('<I', dylib)[0] not in (0xFEEDFACF, 0xFEEDFACE) and struct.unpack_from('>I', dylib)[0] not in (0xCAFEBABE, 0xCAFEBABF):
        raise InjectError('ملف الـ dylib مو Mach-O')
    load_path = f'@executable_path/Frameworks/{dylib_name}'
    with open(ipa_in, 'rb') as f:
        entries, _ = read_central(f)
        app_dir, exe_entry, info = find_app(entries, f)
        new_exe, changed = patch_macho(read_entry(f, exe_entry), load_path, weak)
        dylib_entry_name = f'{app_dir}/Frameworks/{dylib_name}'
        new_e, new_data = _new_entry(exe_entry.name, new_exe, exe_entry.eattr, like=exe_entry)
        dy_e, dy_data = _new_entry(dylib_entry_name, dylib, (0o100755 << 16))
        tmp = ipa_out + '.part'
        written = []
        with open(tmp, 'wb') as out:
            for e in sorted(entries, key=lambda x: x.offset):
                if e.name == dylib_entry_name:
                    continue  # نسخة قديمة من نفس الـ dylib
                off = out.tell()
                if e is exe_entry:
                    out.write(_local_header(new_e)); out.write(new_data)
                    written.append((new_e, off))
                else:
                    _copy_range(f, out, e.offset, e.end)
                    written.append((e, off))
            off = out.tell(); out.write(_local_header(dy_e)); out.write(dy_data); written.append((dy_e, off))
            cd_off = out.tell()
            for e, o in written:
                out.write(_central_record(e, o))
            cd_size = out.tell() - cd_off
            n = len(written)
            if n >= 0xFFFF or cd_off >= U32 or cd_size >= U32:
                z64 = out.tell()
                out.write(struct.pack('<4sQHHIIQQQQ', b'PK\x06\x06', 44, 45, 45, 0, 0, n, n, cd_size, cd_off))
                out.write(struct.pack('<4sIQI', b'PK\x06\x07', 0, z64, 1))
                out.write(struct.pack('<4sHHHHIIH', b'PK\x05\x06', 0, 0, 0xFFFF, 0xFFFF, U32, U32, 0))
            else:
                out.write(struct.pack('<4sHHHHIIH', b'PK\x05\x06', 0, 0, n, n, cd_size, cd_off, 0))
        os.replace(tmp, ipa_out)
    return {'app': info.get('CFBundleDisplayName') or info.get('CFBundleName') or app_dir,
            'bundleId': info.get('CFBundleIdentifier'), 'version': info.get('CFBundleShortVersionString'),
            'executable': exe_entry.name, 'loadPath': load_path, 'alreadyInjected': not changed}


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(8 << 20), b''):
            h.update(chunk)
    return h.hexdigest()


def main(argv=None):
    ap = argparse.ArgumentParser(description='حقن dylib داخل IPA')
    ap.add_argument('ipa'); ap.add_argument('dylib'); ap.add_argument('out')
    ap.add_argument('--name', help='اسم الـ dylib داخل التطبيق (افتراضياً نفس اسم الملف)')
    ap.add_argument('--hard', action='store_true', help='حقن غير-weak: إذا انشالت المكتبة التطبيق ما يفتح (حماية ضد الحذف)')
    a = ap.parse_args(argv)
    try:
        r = inject(a.ipa, a.dylib, a.out, a.name, weak=not a.hard)
    except InjectError as e:
        print('فشل الحقن:', e, file=sys.stderr)
        return 2
    r['size'] = os.path.getsize(a.out); r['sha256'] = sha256_file(a.out)
    import json
    print(json.dumps(r, ensure_ascii=False))
    return 0


if __name__ == '__main__':
    sys.exit(main())
