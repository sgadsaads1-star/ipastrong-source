#!/usr/bin/env python3
"""حقن رسالة IPA Strong بكل تطبيقات المصدر، على دفعات (يشتغل من GitHub Actions).

لكل تطبيق: ينزّل الـ IPA الأصلي ← يحقن ← يرفعه لريليس injected-src-NNN ← يسجّله بـ injected.json.
injected.json هو المرجع: source_guard يبدّل الروابط الأصلية بالمحقونة وقت النشر.

- يكمل من حيث وقف (اللي محقون ما يتعاد إلا إذا تغيّر الـ dylib).
- يحفظ التقدّم كل فترة (commit) حتى لو انقطع التشغيل ما يضيع شي.
- اللي يفشل (رابط ميت، مشفّر، ما اكو مساحة...) يتسجّل ويتعاد بعد أيام، والمشفّر ما يتعاد.
- يمسح نسخ الإصدارات القديمة اللي طلعت من المصدر حتى ما تتراكم بالريليسات.
"""
import argparse
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import urllib.parse
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
ROOT = Path(os.environ.get('INJECT_ROOT', ROOT))  # للاختبار
sys.path.insert(0, str(Path(__file__).resolve().parent))
import ipa_inject  # noqa: E402
from pipeline import injected as injected_map  # noqa: E402

STATE = ROOT / 'injected.json'
ALLOW_FILE = os.environ.get('INJECT_ALLOW_FILE') == '1'  # للاختبار فقط
TAG_PREFIX = 'injected-src-'
MAX_ASSETS = 900                  # حد GitHub ~1000 ملف بالريليس الواحد
MAX_BYTES = 1_900_000_000         # حد GitHub لملف الريليس 2GB
RETRY_DAYS = 3
MAX_TRIES = 3
GC_DAYS = 3                       # نسخة طلع تطبيقها من المصدر من هالمدة تنمسح
PERMANENT = ('مشفّر', 'ما اكو مساحة', 'ليس Mach-O', 'مو IPA', 'too_large')


def now():
    return time.time()


def log(*a):
    print(datetime.now(timezone.utc).strftime('%H:%M:%S'), *a, flush=True)


class GitHubError(RuntimeError):
    """مشكلة بـ GitHub نفسه (مو بالتطبيق): نوقف التشغيل وما نسجّل التطبيق كفاشل."""


def gh(*args, check=True, capture=True):
    r = subprocess.run(['gh', *args], capture_output=capture, text=True)
    if check and r.returncode:
        raise GitHubError(f"gh {' '.join(args[:3])}: {r.stderr.strip()[:300]}")
    return r.stdout


def load_state():
    if STATE.exists():
        s = json.loads(STATE.read_text(encoding='utf-8'))
    else:
        s = {}
    s.setdefault('schema', 1)
    s.setdefault('apps', {})
    s.setdefault('failed', {})
    s.setdefault('releases', {})
    return s


def save_state(state):
    tmp = STATE.with_suffix('.tmp')
    tmp.write_text(json.dumps(state, ensure_ascii=False, indent=1, sort_keys=True) + '\n', encoding='utf-8')
    os.replace(tmp, STATE)


def commit(message):
    subprocess.run(['git', 'add', STATE.name], cwd=ROOT, check=True)
    if subprocess.run(['git', 'diff', '--cached', '--quiet'], cwd=ROOT).returncode == 0:
        return
    subprocess.run(['git', 'commit', '-q', '-m', message], cwd=ROOT, check=True)
    for i in range(5):
        if subprocess.run(['git', 'pull', '-q', '--rebase', '--autostash', 'origin', 'main'], cwd=ROOT).returncode == 0 and \
           subprocess.run(['git', 'push', '-q', 'origin', 'HEAD:main'], cwd=ROOT).returncode == 0:
            return
        time.sleep(5 * (i + 1))
    raise RuntimeError('push failed')


# التطبيقات المرفوعة بريبو صاحب المصدر بس (مو روابط المتاجر الثانية). --scope all للكل.
OWN_PREFIX = 'https://github.com/sgad73055-code/'


def catalog_items(scope='own'):
    """التطبيقات بروابطها الأصلية، مرتّبة: تطبيقاتك أولاً ثم المشهورة ثم GitHub ثم الباقي."""
    source = json.loads((ROOT / 'ipastrong.json').read_text(encoding='utf-8'))
    injected_map.unapply(source, ROOT)
    items = {}
    for app in source['apps']:
        url = app.get('downloadURL')
        if not isinstance(url, str) or not (url.startswith('https://') or (ALLOW_FILE and url.startswith('file://'))):
            continue
        if scope == 'own' and not url.startswith(OWN_PREFIX):
            continue
        owner = bool(app.get('_addedFromLink') or app.get('_sourceURL') == 'local' or app.get('_featured'))
        host = urllib.parse.urlsplit(url).netloc
        rank = (not owner, not app.get('_popular'), host != 'github.com')
        items[url] = {'url': url, 'name': app.get('name', ''), 'size': app.get('size'), 'sha256': app.get('sha256'), 'rank': rank}
    return sorted(items.values(), key=lambda x: x['rank'])


def asset_name(url, name, used):
    base = os.path.basename(urllib.parse.unquote(urllib.parse.urlsplit(url).path))
    if not re.search(r'\.t?ipa$', base, re.I):
        base = (name or 'app') + '.ipa'
    stem = re.sub(r'\.t?ipa$', '', base, flags=re.I)
    stem = re.sub(r'[^A-Za-z0-9._-]+', '_', stem).strip('._')[:90] or 'app'
    cand, i = f'{stem}.ipa', 1
    while cand.lower() in used:
        i += 1
        cand = f'{stem}-{i}.ipa'
    return cand


class Releases:
    def __init__(self, state, repo):
        self.state, self.repo = state, repo
        self.cache = {}

    def assets(self, tag):
        if tag not in self.cache:
            r = subprocess.run(['gh', 'api', f'repos/{self.repo}/releases/tags/{tag}', '--jq', '.id'], capture_output=True, text=True)
            if r.returncode:
                if 'Not Found' in r.stdout + r.stderr:
                    return None
                raise GitHubError(f'release lookup {tag}: {(r.stdout + r.stderr).strip()[:200]}')
            rid = r.stdout.strip()
            names = {}
            page = 1
            while True:
                rows = json.loads(gh('api', f'repos/{self.repo}/releases/{rid}/assets?per_page=100&page={page}'))
                for a in rows:
                    names[a['name'].lower()] = a['id']
                if len(rows) < 100:
                    break
                page += 1
            self.cache[tag] = names
        return self.cache[tag]

    def current(self):
        tags = sorted(self.state['releases']) or [f'{TAG_PREFIX}001']
        tag = tags[-1]
        names = self.assets(tag)
        if names is None:
            gh('release', 'create', tag, '--title', f'IPA Strong — injected {tag[len(TAG_PREFIX):]}',
               '--notes', 'نسخ من تطبيقات المصدر محقونة برسالة IPA Strong الترحيبية. تُدار تلقائياً — لا تعدّل يدوياً.')
            self.cache[tag] = {}
        elif len(names) >= MAX_ASSETS:
            tag = f'{TAG_PREFIX}{int(tag[len(TAG_PREFIX):]) + 1:03d}'
            gh('release', 'create', tag, '--title', f'IPA Strong — injected {tag[len(TAG_PREFIX):]}',
               '--notes', 'نسخ من تطبيقات المصدر محقونة برسالة IPA Strong الترحيبية. تُدار تلقائياً — لا تعدّل يدوياً.')
            self.cache[tag] = {}
        self.state['releases'][tag] = True
        return tag

    def upload(self, tag, path, name):
        names = self.assets(tag)
        if name.lower() in names:
            self.delete(tag, name)
        # gh يرفع باسم الملف نفسه، والملف مسمّى مسبقاً بالاسم المطلوب
        gh('release', 'upload', tag, str(path), '--clobber')
        names[name.lower()] = None
        return f'https://github.com/{self.repo}/releases/download/{tag}/{name}'

    def delete(self, tag, name):
        names = self.assets(tag)
        aid = names.pop(name.lower(), None)
        if aid is None:
            gh('release', 'delete-asset', tag, name, '-y', check=False)
        else:
            gh('api', '-X', 'DELETE', f'repos/{self.repo}/releases/assets/{aid}', check=False)


def download(url, path):
    r = subprocess.run(['curl', '-fsSL', '--retry', '2', '--connect-timeout', '20', '--max-time', '1800',
                        '--max-filesize', str(MAX_BYTES), '-A', 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)',
                        '-o', str(path), '--', url], capture_output=True, text=True)
    if r.returncode == 63:
        raise ipa_inject.InjectError('too_large')
    if r.returncode:
        raise ipa_inject.InjectError(f'download failed ({r.returncode}): {r.stderr.strip()[:200]}')
    with open(path, 'rb') as f:
        if f.read(2) != b'PK':
            raise ipa_inject.InjectError('الرابط ما يرجّع ملف IPA (يمكن صفحة ويب) — مو IPA')


def gc(state, releases, live_urls, t):
    """يمسح النسخ المحقونة لتطبيقات طلعت من المصدر من أكثر من GC_DAYS."""
    removed = 0
    for orig in list(state['apps']):
        e = state['apps'][orig]
        if orig in live_urls:
            e.pop('missingSince', None)
            continue
        e.setdefault('missingSince', t)
        if t - e['missingSince'] > GC_DAYS * 86400:
            releases.delete(e['tag'], e['asset'])
            del state['apps'][orig]
            removed += 1
    for orig in list(state['failed']):
        if orig not in live_urls:
            del state['failed'][orig]
    return removed


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--dylib', default=str(ROOT / 'inject' / 'IPAStrongWelcome.dylib'))
    ap.add_argument('--minutes', type=float, default=320, help='وقت التشغيل الأقصى')
    ap.add_argument('--max-apps', type=int, default=100000)
    ap.add_argument('--commit-every', type=float, default=45, help='دقائق بين كل حفظ')
    ap.add_argument('--dry-run', action='store_true', help='بس يحسب شنو راح يسوي')
    ap.add_argument('--scope', choices=('own', 'all'), default='own', help='own = تطبيقاتك المرفوعة بريبوك بس')
    a = ap.parse_args()

    repo = os.environ.get('GITHUB_REPOSITORY', 'sgad73055-code/ipastrong')
    dylib_sha = ipa_inject.sha256_file(a.dylib)
    state = load_state()
    for url in [u for u, f in state['failed'].items() if f.get('reason', '').startswith('gh ')]:
        del state['failed'][url]
    items = catalog_items(a.scope)
    live = {i['url'] for i in items}
    t0 = now()
    retry_after = RETRY_DAYS * 86400

    def todo(i):
        e = state['apps'].get(i['url'])
        if e and e.get('dylibSha') == dylib_sha and e.get('origSha256') == i['sha256'] and e.get('origSize') == i['size']:
            return False
        f = state['failed'].get(i['url'])
        if f and (any(p in f['reason'] for p in PERMANENT) or f['tries'] >= MAX_TRIES or t0 - f['at'] < retry_after):
            return False
        return True

    queue = [i for i in items if todo(i)]
    done_n = sum(1 for i in items if i['url'] in state['apps'])
    log(f'catalog={len(items)} injected={done_n} todo={len(queue)} failed={len(state["failed"])}')
    if a.dry_run:
        return 0

    releases = Releases(state, repo)
    removed = gc(state, releases, live, t0)
    if removed:
        log(f'gc removed {removed} old copies')
    last_commit = now()
    ok = fail = 0
    work = Path(tempfile.mkdtemp(prefix='inj-'))
    for item in queue[:a.max_apps]:
        if now() - t0 > a.minutes * 60:
            log('time budget reached')
            break
        url = item['url']
        src, out = work / 'in.ipa', work / 'out.ipa'
        try:
            download(url, src)
            info = ipa_inject.inject(str(src), a.dylib, str(out))
            size = out.stat().st_size
            if size > MAX_BYTES:
                raise ipa_inject.InjectError('too_large')
            old = state['apps'].get(url)
            if old:
                tag, name = old['tag'], old['asset']
            else:
                tag = releases.current()
                name = asset_name(url, item['name'], releases.assets(tag))
            staged = work / name
            os.replace(out, staged)
            new_url = releases.upload(tag, staged, name)
            state['apps'][url] = {'url': new_url, 'tag': tag, 'asset': name, 'size': size,
                                  'sha256': ipa_inject.sha256_file(staged), 'origSize': item['size'],
                                  'origSha256': item['sha256'], 'dylibSha': dylib_sha, 'at': int(now())}
            state['failed'].pop(url, None)
            ok += 1
            log('ok', info.get('app'), info.get('version'), f'{size / 1e6:.0f}MB')
        except GitHubError as e:
            log('github error, stopping:', str(e)[:200])
            save_state(state)
            commit(f'Injected IPAs: +{ok} ({len(state["apps"])} total)')
            return 1
        except (ipa_inject.InjectError, OSError) as e:
            f = state['failed'].get(url, {'tries': 0})
            state['failed'][url] = {'reason': str(e)[:300], 'at': int(now()), 'tries': f['tries'] + 1}
            fail += 1
            log('fail', item['name'], str(e)[:160])
        finally:
            for p in work.iterdir():
                p.unlink()
        save_state(state)
        if now() - last_commit > a.commit_every * 60:
            commit(f'Injected IPAs: +{ok} ({len(state["apps"])} total)')
            last_commit = now()
    save_state(state)
    commit(f'Injected IPAs: +{ok} ({len(state["apps"])} total)')
    log(f'done ok={ok} fail={fail} total={len(state["apps"])} remaining={max(0, len(queue) - ok - fail)}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
