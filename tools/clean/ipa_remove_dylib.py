"""Remove injected dylibs (e.g. other stores' welcome popups) from an IPA.

Usage: python3 -I ipa_remove_dylib.py in.ipa out.ipa NAME[,NAME...]
NAME is the dylib file name, e.g. IPAOMTKWelcome.dylib. For every Mach-O slice
of the main executable the matching LC_LOAD_DYLIB / LC_LOAD_WEAK_DYLIB command
is removed, then the dylib file itself is dropped from the bundle. The IPA is
re-signed at install time, so the old signature is not kept valid here.
Prints one JSON report line; exits non-zero if nothing was removed.
"""
import json
import os
import plistlib
import shutil
import struct
import sys
import tempfile
import zipfile

LOAD_CMDS = {0xC, 0x80000018, 0x8000001F, 0x80000023}  # LOAD, WEAK, REEXPORT, UPWARD
FAT_MAGICS = {0xCAFEBABE: 20, 0xCAFEBABF: 32}


def strip_slice(buf, off, names):
    magic = struct.unpack_from('<I', buf, off)[0]
    if magic not in (0xFEEDFACE, 0xFEEDFACF):
        return []
    hdr = 28 if magic == 0xFEEDFACE else 32
    ncmds, sizeofcmds = struct.unpack_from('<II', buf, off + 16)
    start = off + hdr
    cmds, p = [], start
    for _ in range(ncmds):
        cmd, size = struct.unpack_from('<II', buf, p)
        cmds.append((cmd, bytes(buf[p:p + size])))
        p += size
    keep, removed = [], []
    for cmd, data in cmds:
        if cmd in LOAD_CMDS:
            name_off = struct.unpack_from('<I', data, 8)[0]
            path = data[name_off:].split(b'\0', 1)[0].decode('utf-8', 'replace')
            if os.path.basename(path) in names:
                removed.append(path)
                continue
        keep.append((cmd, data))
    if removed:
        blob = b''.join(d for _, d in keep)
        buf[start:start + sizeofcmds] = blob + b'\0' * (sizeofcmds - len(blob))
        struct.pack_into('<II', buf, off + 16, len(keep), len(blob))
    return removed


def strip_binary(path, names):
    buf = bytearray(open(path, 'rb').read())
    magic = struct.unpack_from('>I', buf, 0)[0]
    removed = []
    if magic in FAT_MAGICS:
        n = struct.unpack_from('>I', buf, 4)[0]
        step = FAT_MAGICS[magic]
        for i in range(n):
            e = 8 + i * step
            off = struct.unpack_from('>Q' if step == 32 else '>I', buf, e + 8)[0]
            removed += strip_slice(buf, off, names)
    else:
        removed = strip_slice(buf, 0, names)
    if removed:
        with open(path, 'wb') as f:
            f.write(buf)
    return removed


def main(src, dst, names):
    names = {n.strip() for n in names.split(',') if n.strip()}
    with tempfile.TemporaryDirectory() as d:
        with zipfile.ZipFile(src) as z:
            for m in z.infolist():
                target = os.path.realpath(os.path.join(d, m.filename))
                if not target.startswith(os.path.realpath(d) + os.sep):
                    raise SystemExit('unsafe path in IPA: ' + m.filename)
            z.extractall(d)
        payload = os.path.join(d, 'Payload')
        app = next(os.path.join(payload, a) for a in os.listdir(payload) if a.endswith('.app'))
        info = plistlib.load(open(os.path.join(app, 'Info.plist'), 'rb'))
        exe = os.path.join(app, info['CFBundleExecutable'])
        removed = strip_binary(exe, names)
        deleted = []
        for root, _, files in os.walk(app):
            for f in files:
                if f in names:
                    os.remove(os.path.join(root, f))
                    deleted.append(os.path.relpath(os.path.join(root, f), d))
        if not removed and not deleted:
            raise SystemExit('nothing matched: ' + ', '.join(sorted(names)))
        tmp = dst + '.part'
        with zipfile.ZipFile(tmp, 'w', zipfile.ZIP_DEFLATED) as z:
            for root, dirs, files in os.walk(payload):
                dirs.sort()
                for f in sorted(files):
                    full = os.path.join(root, f)
                    z.write(full, os.path.relpath(full, d))
        shutil.move(tmp, dst)
    print(json.dumps({'bundle': info.get('CFBundleIdentifier'), 'version': info.get('CFBundleShortVersionString'),
                      'removedLoadCommands': removed, 'deletedFiles': deleted}, ensure_ascii=False))


if __name__ == '__main__':
    if len(sys.argv) != 4:
        raise SystemExit(__doc__)
    main(*sys.argv[1:])
