import json, os, shutil, subprocess, sys, tempfile, unittest, zipfile
HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, '..', '..'))
sys.path.insert(0, HERE); sys.path.insert(0, REPO)
from test_ipa_inject import make_ipa, macho64, load_cmds
from pipeline import injected


def sh(*a, cwd):
    subprocess.run(a, cwd=cwd, check=True, capture_output=True)


class Batch(unittest.TestCase):
    def setUp(self):
        self.t = tempfile.mkdtemp()
        self.root = os.path.join(self.t, 'repo'); os.makedirs(self.root + '/inject')
        self.gh = os.path.join(self.t, 'gh'); os.makedirs(self.gh)
        self.bin = os.path.join(self.t, 'bin'); os.makedirs(self.bin)
        with open(os.path.join(self.bin, 'gh'), 'w') as f:
            f.write(f'#!/bin/sh\nexec {sys.executable} {HERE}/fake_gh.py "$@"\n')
        os.chmod(os.path.join(self.bin, 'gh'), 0o755)
        open(self.root + '/inject/IPAStrongWelcome.dylib', 'wb').write(macho64())
        self.ipas = []
        apps = []
        for i in range(3):
            p = os.path.join(self.t, f'App {i}.ipa'); make_ipa(p, macho64())
            apps.append({'name': f'App{i}', 'downloadURL': 'file://' + p.replace(' ', '%20'), 'size': os.path.getsize(p), 'sha256': 'x' * 64,
                         'versions': [{'version': '1', 'downloadURL': 'file://' + p.replace(' ', '%20'), 'size': os.path.getsize(p)}]})
        # file:// مو https، فنستخدم https وهمي بالكتالوج ونحوّله بـ curl عبر ملف config؟ أبسط: نسمح بالروابط بالاختبار
        self.apps = apps
        json.dump({'apps': apps}, open(self.root + '/ipastrong.json', 'w'))
        bare = os.path.join(self.t, 'remote.git')
        sh('git', 'init', '-q', '--bare', bare, cwd=self.t)
        sh('git', 'init', '-q', '-b', 'main', cwd=self.root)
        sh('git', 'config', 'user.email', 't@t', cwd=self.root); sh('git', 'config', 'user.name', 't', cwd=self.root)
        sh('git', 'add', '-A', cwd=self.root); sh('git', 'commit', '-q', '-m', 'init', cwd=self.root)
        sh('git', 'remote', 'add', 'origin', bare, cwd=self.root); sh('git', 'push', '-q', 'origin', 'main', cwd=self.root)

    def run_batch(self, *args):
        env = dict(os.environ, INJECT_ROOT=self.root, FAKE_GH_DIR=self.gh, PATH=self.bin + ':' + os.environ['PATH'],
                   INJECT_ALLOW_FILE='1', GITHUB_REPOSITORY='o/r')
        return subprocess.run([sys.executable, os.path.join(HERE, 'batch.py'), '--scope', 'all', *args], env=env, capture_output=True, text=True)

    def test_end_to_end(self):
        r = self.run_batch()
        self.assertEqual(r.returncode, 0, r.stderr + r.stdout)
        state = json.load(open(self.root + '/injected.json'))
        self.assertEqual(len(state['apps']), 3, r.stdout)
        files = os.listdir(os.path.join(self.gh, 'injected-src-001'))
        self.assertEqual(sorted(files), ['App_0.ipa', 'App_1.ipa', 'App_2.ipa'])
        z = zipfile.ZipFile(os.path.join(self.gh, 'injected-src-001', 'App_0.ipa'))
        self.assertIn('@executable_path/Frameworks/IPAStrongWelcome.dylib', load_cmds(z.read('Payload/Test.app/Test')))
        # تم الحفظ والرفع للريموت
        log = subprocess.run(['git', 'log', '--oneline', 'origin/main'], cwd=self.root, capture_output=True, text=True).stdout
        self.assertIn('Injected IPAs: +3', log)
        # المصدر: apply يبدّل، unapply يرجّع الأصل بالضبط
        src = json.load(open(self.root + '/ipastrong.json'))
        orig = json.loads(json.dumps(src))
        self.assertEqual(injected.apply(src, self.root), 3)
        self.assertTrue(src['apps'][0]['downloadURL'].startswith('https://github.com/o/r/releases/download/injected-src-001/'))
        self.assertEqual(src['apps'][0]['versions'][0]['downloadURL'], src['apps'][0]['downloadURL'])
        self.assertEqual(src['apps'][0]['size'], state['apps'][self.apps[0]['downloadURL']]['size'])
        self.assertEqual(injected.apply(src, self.root), 0)  # idempotent
        injected.unapply(src, self.root)
        self.assertEqual(src, orig)
        # تشغيل ثاني ما يعيد شي
        r = self.run_batch()
        self.assertIn('todo=0', r.stdout)

    def test_failures_and_gc(self):
        self.apps.append({'name': 'Dead', 'downloadURL': 'file:///nonexistent/x.ipa'})
        json.dump({'apps': self.apps}, open(self.root + '/ipastrong.json', 'w'))
        r = self.run_batch()
        state = json.load(open(self.root + '/injected.json'))
        self.assertEqual(len(state['apps']), 3)
        self.assertIn('file:///nonexistent/x.ipa', state['failed'])
        # التطبيق ينشال من المصدر → بعد GC_DAYS تنمسح نسخته
        removed = self.apps.pop(0)['downloadURL']
        json.dump({'apps': self.apps}, open(self.root + '/ipastrong.json', 'w'))
        state['apps'][removed]['missingSince'] = 1
        json.dump(state, open(self.root + '/injected.json', 'w'))
        r = self.run_batch()
        state = json.load(open(self.root + '/injected.json'))
        self.assertNotIn(removed, state['apps'])
        self.assertNotIn('App_0.ipa', os.listdir(os.path.join(self.gh, 'injected-src-001')))
        self.assertIn('file:///nonexistent/x.ipa', state['failed'])  # لسه بالمصدر

    def test_scope_own_skips_other_hosts(self):
        env = dict(os.environ, INJECT_ROOT=self.root, FAKE_GH_DIR=self.gh, PATH=self.bin + ':' + os.environ['PATH'], INJECT_ALLOW_FILE='1')
        r = subprocess.run([sys.executable, os.path.join(HERE, 'batch.py'), '--dry-run'], env=env, capture_output=True, text=True)
        self.assertIn('catalog=0', r.stdout)

    def test_dry_run(self):
        r = self.run_batch('--dry-run')
        self.assertIn('todo=3', r.stdout)
        self.assertFalse(os.path.exists(self.root + '/injected.json'))


if __name__ == '__main__':
    unittest.main()
