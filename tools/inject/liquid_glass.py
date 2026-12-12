#!/usr/bin/env python3
"""يفعّل شكل Liquid Glass (iOS 26) لتطبيق جاهز مبني بأدوات أبل القديمة.

    python3 tools/inject/liquid_glass.py in.ipa out.ipa [--sdk 26.0]

iOS 26 يعطي الشكل الزجاجي الجديد (الشريط السفلي العائم، أشرطة التنقل، القوائم) بس للتطبيقات
اللي مبنية بـ SDK 26 أو أحدث، والقديمة تبقى بالشكل القديم (وضع التوافق).
هالسكربت يغيّر رقم الـ SDK المكتوب بالملف التنفيذي الرئيسي (LC_BUILD_VERSION أو
LC_VERSION_MIN_IPHONEOS) لكل المعماريات، ويشيل UIDesignRequiresCompatibility من Info.plist.
الكود نفسه ما يتغيّر. الناتج غير موقّع: يتوقّع بعدها كالعادة.
تنبيه: التطبيق يتصرّف كأنه مبني حديثاً، فلازم يتجرّب على جهاز قبل النشر.
"""
import argparse
import plistlib
import struct
import sys
import zipfile

LC_BUILD_VERSION = 0x32
LC_VERSION_MIN_IPHONEOS = 0x25


def _ver(s):
    parts = [int(x) for x in s.split('.')] + [0, 0]
    return (parts[0] << 16) | (parts[1] << 8) | parts[2]


def _fmt(v):
    return f'{v >> 16}.{(v >> 8) & 255}'


def _first_section_offset(buf, off, hdr, ncmds):
    p, low = off + hdr, None
    for _ in range(ncmds):
        cmd, size = struct.unpack_from('<II', buf, p)
        if cmd in (0x19, 0x1):
            is64 = cmd == 0x19
            nsects = struct.unpack_from('<I', buf, p + (64 if is64 else 48))[0]
            q = p + (72 if is64 else 56)
            for _ in range(nsects):
                o = struct.unpack_from('<I', buf, q + (48 if is64 else 40))[0]
                if o and (low is None or o < low):
                    low = o
                q += 80 if is64 else 68
        p += size
    return low


def _to_build_version(buf, off, hdr, p, minos, sdk):
    ncmds, sizeofcmds = struct.unpack_from('<II', buf, off + 16)
    end = off + hdr + sizeofcmds
    low = _first_section_offset(buf, off, hdr, ncmds)
    if low is None or end + 8 > off + low or any(buf[end:end + 8]):
        raise SystemExit('ما اكو مساحة بالملف حتى أبدّل صيغة رقم الـ SDK')
    new = struct.pack('<IIIIII', LC_BUILD_VERSION, 24, 2, minos, sdk, 0)  # 2 = iOS
    buf[p:end + 8] = new + bytes(buf[p + 16:end])
    struct.pack_into('<I', buf, off + 20, sizeofcmds + 8)


def patch_macho(buf, sdk):
    """يرجّع قائمة (قديم، جديد) لكل معمارية انعدلت."""
    magic = struct.unpack_from('>I', buf, 0)[0]
    if magic in (0xCAFEBABE, 0xCAFEBABF):
        n = struct.unpack_from('>I', buf, 4)[0]
        step = 20 if magic == 0xCAFEBABE else 32
        offs = []
        for k in range(n):
            if magic == 0xCAFEBABE:
                offs.append(struct.unpack_from('>I', buf, 8 + step * k + 8)[0])
            else:
                offs.append(struct.unpack_from('>Q', buf, 8 + step * k + 8)[0])
    else:
        offs = [0]
    changed = []
    for off in offs:
        m = struct.unpack_from('<I', buf, off)[0]
        if m == 0xFEEDFACF:
            hdr = 32
        elif m == 0xFEEDFACE:
            hdr = 28
        else:
            raise SystemExit('الملف التنفيذي ليس Mach-O')
        ncmds = struct.unpack_from('<I', buf, off + 16)[0]
        p = off + hdr
        found = False
        for _ in range(ncmds):
            cmd, size = struct.unpack_from('<II', buf, p)
            if cmd == LC_BUILD_VERSION:
                old = struct.unpack_from('<I', buf, p + 16)[0]
                struct.pack_into('<I', buf, p + 16, max(old, sdk))
                changed.append((old, max(old, sdk)))
                found = True
            elif cmd == LC_VERSION_MIN_IPHONEOS:
                # الصيغة القديمة: نبدّلها بـ LC_BUILD_VERSION (24 بايت بدل 16) لأن iOS 26
                # يقرّر الشكل الجديد من رقم الـ SDK، والأضمن يكون بالصيغة الحديثة.
                minos, old = struct.unpack_from('<II', buf, p + 8)
                _to_build_version(buf, off, hdr, p, minos, max(old, sdk))
                changed.append((old, max(old, sdk)))
                found = True
                size = 24
            p += size
        if not found:
            raise SystemExit('ما لكيت رقم الـ SDK بالملف التنفيذي')
    return changed


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('src')
    ap.add_argument('dst')
    ap.add_argument('--sdk', default='26.0')
    a = ap.parse_args()
    sdk = _ver(a.sdk)
    zin = zipfile.ZipFile(a.src)
    names = zin.namelist()
    plist_name = next(x for x in names if x.startswith('Payload/') and x.endswith('.app/Info.plist') and x.count('/') == 2)
    info = plistlib.loads(zin.read(plist_name))
    exe_name = plist_name.rsplit('/', 1)[0] + '/' + info['CFBundleExecutable']
    with zipfile.ZipFile(a.dst, 'w', allowZip64=True) as zout:
        for item in zin.infolist():
            data = zin.read(item)
            if item.filename == exe_name:
                buf = bytearray(data)
                for old, new in patch_macho(buf, sdk):
                    print(f'SDK: {_fmt(old)} -> {_fmt(new)}')
                data = bytes(buf)
            elif item.filename == plist_name:
                if info.pop('UIDesignRequiresCompatibility', None) is not None:
                    print('شلت UIDesignRequiresCompatibility')
                info['DTSDKName'] = f'iphoneos{a.sdk}'
                data = plistlib.dumps(info, fmt=plistlib.FMT_BINARY)
            zout.writestr(item, data, compress_type=item.compress_type)
    print('OK:', a.dst)


if __name__ == '__main__':
    sys.exit(main())
