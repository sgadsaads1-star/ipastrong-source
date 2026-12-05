import io, os, plistlib, struct, sys, tempfile, unittest, zipfile
sys.path.insert(0, os.path.dirname(__file__))
import ipa_inject as inj

PATH = '@executable_path/Frameworks/Test.dylib'


def macho64(pad=0x4000, encrypted=False):
    """Mach-O arm64 بسيط: segment __TEXT فيه section يبدأ عند pad."""
    cmds = b''
    seg = struct.pack('<II16sQQQQIIII', 0x19, 72 + 80, b'__TEXT', 0, pad + 0x100, 0, pad + 0x100, 5, 5, 1, 0)
    sect = struct.pack('<16s16sQQIIIIIIII', b'__text', b'__TEXT', pad, 0x100, pad, 2, 0, 0, 0x80000400, 0, 0, 0)
    cmds += seg + sect
    if encrypted:
        cmds += struct.pack('<IIIII', 0x2C, 24, pad, 0x100, 1) + b'\0' * 4
    hdr = struct.pack('<IiiIIIII', 0xFEEDFACF, 0x0100000C, 0, 2, 1 + encrypted, len(cmds), 0x200085, 0)
    body = hdr + cmds
    return body + b'\0' * (pad - len(body)) + b'\xAA' * 0x100


def macho32(pad=0x1000):
    seg = struct.pack('<II16sIIIIIIII', 0x1, 56 + 68, b'__TEXT', 0, pad + 0x40, 0, pad + 0x40, 5, 5, 1, 0)
    sect = struct.pack('<16s16sIIIIIIIII', b'__text', b'__TEXT', pad, 0x40, pad, 2, 0, 0, 0x80000400, 0, 0)
    hdr = struct.pack('<IiiIIII', 0xFEEDFACE, 12, 9, 2, 1, len(seg + sect), 0)
    body = hdr + seg + sect
    return body + b'\0' * (pad - len(body)) + b'\xBB' * 0x40


def fat(*slices):
    out = bytearray(struct.pack('>II', 0xCAFEBABE, len(slices)))
    off = 0x4000
    arch = b''
    data = b''
    for s in slices:
        arch += struct.pack('>iiIII', 12, 0, off + len(data), len(s), 14)
        data += s + b'\0' * (-len(s) % 0x4000)
    out += arch
    out += b'\0' * (0x4000 - len(out))
    return bytes(out) + data


def load_cmds(buf, off=0):
    magic = struct.unpack_from('<I', buf, off)[0]
    hdr = 32 if magic == 0xFEEDFACF else 28
    n = struct.unpack_from('<I', buf, off + 16)[0]
    p, names = off + hdr, []
    for _ in range(n):
        cmd, size = struct.unpack_from('<II', buf, p)
        if cmd == 0x80000018:
            names.append(buf[p + 24:p + size].split(b'\0')[0].decode())
        p += size
    return names


def make_ipa(path, exe, many=0, symlink=True):
    with zipfile.ZipFile(path, 'w') as z:
        z.writestr('Payload/', '')
        info = plistlib.dumps({'CFBundleExecutable': 'Test', 'CFBundleIdentifier': 'com.t', 'CFBundleShortVersionString': '1.0'})
        z.writestr(zipfile.ZipInfo('Payload/Test.app/Info.plist'), info, zipfile.ZIP_DEFLATED)
        zi = zipfile.ZipInfo('Payload/Test.app/Test'); zi.external_attr = 0o100755 << 16
        z.writestr(zi, exe, zipfile.ZIP_DEFLATED)
        z.writestr('Payload/Test.app/stored.bin', os.urandom(5000), zipfile.ZIP_STORED)
        z.writestr('Payload/Test.app/عربي.txt', 'مرحبا', zipfile.ZIP_DEFLATED)
        if symlink:
            zl = zipfile.ZipInfo('Payload/Test.app/link'); zl.external_attr = 0o120777 << 16
            z.writestr(zl, 'stored.bin')
        for i in range(many):
            z.writestr(f'Payload/Test.app/r/{i}', b'', zipfile.ZIP_STORED)


class T(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.mkdtemp()
        self.dylib = os.path.join(self.d, 'Test.dylib')
        open(self.dylib, 'wb').write(macho64())

    def run_inject(self, exe, **kw):
        src, out = os.path.join(self.d, 'in.ipa'), os.path.join(self.d, 'out.ipa')
        make_ipa(src, exe, **kw)
        r = inj.inject(src, self.dylib, out)
        return src, out, r

    def check_same(self, src, out):
        a, b = zipfile.ZipFile(src), zipfile.ZipFile(out)
        self.assertIsNone(b.testzip())
        for i in a.infolist():
            if i.filename != 'Payload/Test.app/Test':
                self.assertEqual(a.read(i), b.read(i.filename))
                self.assertEqual(i.external_attr, b.getinfo(i.filename).external_attr)
        self.assertEqual(b.read('Payload/Test.app/Frameworks/Test.dylib'), open(self.dylib, 'rb').read())
        self.assertEqual(b.getinfo('Payload/Test.app/Test').external_attr, 0o100755 << 16)
        return b

    def test_thin(self):
        src, out, r = self.run_inject(macho64())
        b = self.check_same(src, out)
        exe = b.read('Payload/Test.app/Test')
        self.assertEqual(load_cmds(exe), [PATH])
        self.assertEqual(exe[0x4000:], b'\xAA' * 0x100)  # الكود ما تغيّر
        self.assertFalse(r['alreadyInjected'])

    def test_idempotent(self):
        src, out, _ = self.run_inject(macho64())
        out2 = os.path.join(self.d, 'out2.ipa')
        r = inj.inject(out, self.dylib, out2)
        self.assertTrue(r['alreadyInjected'])
        z = zipfile.ZipFile(out2)
        self.assertIsNone(z.testzip())
        self.assertEqual(load_cmds(z.read('Payload/Test.app/Test')), [PATH])
        self.assertEqual(sum(1 for n in z.namelist() if n.endswith('Test.dylib')), 1)

    def test_fat(self):
        exe = fat(macho32(), macho64())
        src, out, _ = self.run_inject(exe)
        b = self.check_same(src, out).read('Payload/Test.app/Test')
        n = struct.unpack_from('>I', b, 4)[0]
        for i in range(n):
            off = struct.unpack_from('>I', b, 8 + i * 20 + 8)[0]
            self.assertEqual(load_cmds(b, off), [PATH])

    def test_no_space(self):
        with self.assertRaises(inj.InjectError):
            self.run_inject(macho64(pad=0xD0))

    def test_encrypted(self):
        with self.assertRaises(inj.InjectError):
            self.run_inject(macho64(encrypted=True))

    def test_not_ipa(self):
        p = os.path.join(self.d, 'x.ipa'); open(p, 'wb').write(b'hello')
        with self.assertRaises(inj.InjectError):
            inj.inject(p, self.dylib, os.path.join(self.d, 'o.ipa'))

    def test_zip64_many_entries(self):
        src, out, _ = self.run_inject(macho64(), many=70000, symlink=False)
        z = zipfile.ZipFile(out)
        self.assertEqual(len(z.namelist()), len(zipfile.ZipFile(src).namelist()) + 1)
        self.assertEqual(load_cmds(z.read('Payload/Test.app/Test')), [PATH])
        self.assertIsNone(z.testzip())


if __name__ == '__main__':
    unittest.main()


import shutil, subprocess
NODE = shutil.which('node')
JS = os.path.join(os.path.dirname(__file__), '..', '..', 'inject', 'test-node.cjs')


@unittest.skipUnless(NODE, 'node غير موجود')
class JSPage(T):
    """نفس الاختبارات على كود صفحة الويب (inject/ipa-inject.js)."""
    def run_inject(self, exe, **kw):
        src, out = os.path.join(self.d, 'in.ipa'), os.path.join(self.d, 'out.ipa')
        make_ipa(src, exe, **kw)
        r = self._js(src, out)
        return src, out, r

    def _js(self, src, out):
        p = subprocess.run([NODE, JS, src, self.dylib, out], capture_output=True, text=True)
        if p.returncode:
            raise inj.InjectError(p.stderr)
        import json
        info = json.loads(p.stdout)
        return {'alreadyInjected': info['injected'][0]['alreadyInjected']}

    def test_idempotent(self):
        src, out, _ = self.run_inject(macho64())
        out2 = os.path.join(self.d, 'out2.ipa')
        self.assertTrue(self._js(out, out2)['alreadyInjected'])
        z = zipfile.ZipFile(out2)
        self.assertIsNone(z.testzip())
        self.assertEqual(load_cmds(z.read('Payload/Test.app/Test')), [PATH])

    def test_not_ipa(self):
        p = os.path.join(self.d, 'x.ipa'); open(p, 'wb').write(b'hello')
        with self.assertRaises(inj.InjectError):
            self._js(p, os.path.join(self.d, 'o.ipa'))

    def test_binary_plist(self):
        src, out = os.path.join(self.d, 'in.ipa'), os.path.join(self.d, 'out.ipa')
        with zipfile.ZipFile(src, 'w') as z:
            z.writestr('Payload/Test.app/Info.plist', plistlib.dumps({'CFBundleExecutable': 'Test', 'CFBundleDisplayName': 'تجربة', 'N': 5, 'B': True, 'L': [1]}, fmt=plistlib.FMT_BINARY), zipfile.ZIP_DEFLATED)
            z.writestr('Payload/Test.app/Test', macho64(), zipfile.ZIP_DEFLATED)
        self._js(src, out)
        self.assertEqual(load_cmds(zipfile.ZipFile(out).read('Payload/Test.app/Test')), [PATH])


if __name__ == '__main__':
    unittest.main()
