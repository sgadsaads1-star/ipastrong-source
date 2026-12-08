"""تطبيقات إضافية تظهر بالموقع بس (مو بـ ipastrong.json).

يسحب سورس خارجي (siteOnlySources بملف source-config.json)، يشيل أي اسم أو
قناة للمصدر، ويحذف المحظور والموجود أصلاً بـ ipastrong.json، ويكتب
site-extra-apps.json اللي يقراه assets/home.js.
"""
import json
import re
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from blocked_apps import is_blocked  # noqa: E402
from pipeline.branding import BRAND, clean_name, clean_text  # noqa: E402

OUT = ROOT / 'site-extra-apps.json'
# روابط محذوفة يدوياً (نفس قائمة merge_sources): ما ترجع حتى لو المصدر الخارجي لسه يعرضها
EXCLUDED = set(json.loads((ROOT / 'excluded-downloads.json').read_text(encoding='utf-8')).get('urls', []))
KEEP = ('name', 'bundleIdentifier', 'version', 'versionDate', 'size', 'iconURL',
        'localizedDescription', 'category', 'downloadURL')
# Source credits that must never show on the site.
HIDE = re.compile(r'i?\s*kira\s*plus|ikiraplus|@ikira\w*', re.I)
PROMO_LINE = re.compile(r'(t\.me/|telegram\.me/|قناتنا|تابعونا|انضم)', re.I)


def scrub(text):
    text = clean_text(str(text or ''))
    lines = [l for l in text.split('\n') if not PROMO_LINE.search(l) and not HIDE.search(l)]
    return re.sub(r'\n{3,}', '\n\n', '\n'.join(lines)).strip()


def first_version(app):
    versions = app.get('versions') if isinstance(app.get('versions'), list) else []
    return versions[0] if versions and isinstance(versions[0], dict) else {}


def convert(app):
    v = first_version(app)
    out = {
        'name': clean_name(app.get('name')),
        'bundleIdentifier': app.get('bundleIdentifier') or app.get('bundleId') or '',
        'version': app.get('version') or v.get('version') or '',
        'versionDate': app.get('versionDate') or v.get('date') or app.get('updatedAt') or '',
        'size': app.get('size') or v.get('size') or 0,
        'iconURL': app.get('iconURL') or '',
        'localizedDescription': scrub(app.get('localizedDescription')),
        'category': app.get('category') or '',
        'downloadURL': app.get('downloadURL') or v.get('downloadURL') or '',
        'developerName': BRAND,
    }
    # The bundle ID is only displayed on the site; the IPA itself is untouched.
    out['bundleIdentifier'] = re.sub(r'ikiraplus', 'ipastrong', out['bundleIdentifier'], flags=re.I)
    if HIDE.search(out['name']):
        out['name'] = HIDE.sub('', out['name']).strip(' -_') or out['name']
    return {k: out[k] for k in KEEP + ('developerName',)}


def build(upstream, published):
    have = {a.get('downloadURL') for a in published.get('apps', [])}
    seen, apps = set(), []
    for raw in upstream.get('apps', []):
        if not isinstance(raw, dict):
            continue
        app = convert(raw)
        url = app['downloadURL']
        if not url.startswith('https://') or url in have or url in seen or url in EXCLUDED or is_blocked(app):
            continue
        seen.add(url)
        apps.append(app)
    return {'name': BRAND, 'apps': apps}


def fetch(url):
    req = urllib.request.Request(url, headers={'User-Agent': 'IPAStrong/1.0'})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)


def main():
    config = json.loads((ROOT / 'source-config.json').read_text(encoding='utf-8'))
    urls = config.get('siteOnlySources', [])
    published = json.loads((ROOT / 'ipastrong.json').read_text(encoding='utf-8'))
    merged = {'name': BRAND, 'apps': []}
    for url in urls:
        try:
            part = build(fetch(url), {'apps': published['apps'] + merged['apps']})
        except Exception as error:  # keep the previous file if a source is down
            print(f'site-only source failed: {error}', file=sys.stderr)
            if OUT.exists():
                return 0
            raise
        merged['apps'] += part['apps']
    text = json.dumps(merged, ensure_ascii=False, separators=(',', ':'))
    if HIDE.search(re.sub(r'https?://\S+?(?=[",])', '', text)):
        raise SystemExit('source credit still visible; refusing to write')
    OUT.write_text(text + '\n', encoding='utf-8')
    print(json.dumps({'siteOnlyApps': len(merged['apps'])}))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
