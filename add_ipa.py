"""Add an IPA to the IPA Strong source from a link. Three inputs only:

  ADD_URL          direct IPA link (required; a link pasted twice is fixed automatically)
  ADD_NAME         name shown in the source (optional, else the name inside the IPA)
  ADD_DESCRIPTION  description (optional, "\\n" = new line, else the App Store description)

Everything else is read by itself: bundle ID, version and size from the IPA, then icon,
screenshots, description and category from the App Store. The App Store never blocks
the add: when the app is not found (or the App Store is down) those fields stay empty
and the icon inside the IPA is used. A link already in the source is updated, not doubled.
Standard library only.
"""
import difflib
import html
import json
import os
from pathlib import Path
import re
import urllib.parse
import urllib.request

import manage_catalog as manager

COUNTRIES = ('us', 'sa', 'ae', 'gb', 'vn', 'th', 'id', 'tw', 'kr', 'jp', 'br', 'tr', 'ru', 'in')
MAX_SHOTS = 10
MAX_DESCRIPTION = 1500
GENRES = {'games': 'games', 'entertainment': 'entertainment', 'photo & video': 'photo-video',
          'social networking': 'social', 'utilities': 'utilities', 'lifestyle': 'lifestyle',
          'developer tools': 'developer', 'music': 'entertainment', 'productivity': 'utilities',
          'sports': 'entertainment'}


def env(name):
    return os.environ.get('ADD_' + name, '').strip()


# Text GitHub's page adds when the Run-workflow form is copied along with the description.
_PAGE_JUNK = re.compile(r'\s*(?:\bdescription\s+)?(?:Cancel\s+Run\s+workflow|Skip\s+to\s+content|Workflow\s+run\s+was\s+successfully\s+requested)\b.*$', re.S | re.I)


def clean_description(value):
    """Drops a GitHub page pasted after the description by mistake."""
    return _PAGE_JUNK.sub('', value).strip()


def clean_url(value):
    """First https link in the text; fixes a link pasted twice or with spaces/quotes around it."""
    value = value.strip().strip('"\'<>')
    starts = [m.start() for m in re.finditer(r'https?://', value)]
    if not starts:
        raise ValueError('حط رابط ملف IPA المباشر (يبدأ بـ https://)')
    url = value[starts[0]:starts[1] if len(starts) > 1 else None]
    url = re.split(r'\s', url, 1)[0].rstrip('.,،)')
    if url.startswith('http://'):
        url = 'https://' + url[7:]
    return url


def itunes(endpoint, params):
    url = 'https://itunes.apple.com/' + endpoint + '?' + urllib.parse.urlencode(params)
    request = urllib.request.Request(url, headers={'User-Agent': 'IPA-Strong-Importer/2.0'})
    with urllib.request.urlopen(request, timeout=15) as response:
        data = json.loads(response.read(3 * 1024 * 1024))
    return [r for r in data.get('results') or [] if isinstance(r, dict) and r.get('kind') == 'software']


def simple(text):
    return re.sub(r'[\W_]+', '', str(text or '').casefold())


def same_name(a, b):
    a, b = simple(a), simple(b)
    return bool(a and b) and (a == b or difflib.SequenceMatcher(None, a, b).ratio() >= 0.85)


def find_on_app_store(bundle, names):
    """Same bundle ID first (exact), then a name search that must really match. Never raises."""
    try:
        for country in COUNTRIES:
            for record in itunes('lookup', {'bundleId': bundle, 'country': country}):
                if str(record.get('bundleId', '')).casefold() == bundle.casefold():
                    return record
        for name in dict.fromkeys(n for n in names if simple(n)):
            for country in COUNTRIES[:2]:
                for record in itunes('search', {'term': name, 'country': country, 'entity': 'software', 'limit': 10}):
                    if str(record.get('bundleId', '')).casefold() == bundle.casefold() or same_name(record.get('trackName'), name):
                        return record
    except (OSError, ValueError):
        pass
    return None


def https_list(values):
    return list(dict.fromkeys(v for v in values or [] if isinstance(v, str) and v.startswith('https://')))


def from_app_store(record):
    fields = {}
    icon = record.get('artworkUrl512') or record.get('artworkUrl100') or ''
    if icon.startswith('https://'):
        fields['iconURL'] = re.sub(r'/\d+x\d+bb\.(png|jpg|jpeg|webp)$', r'/512x512bb.\1', icon)
    shots = (https_list(record.get('screenshotUrls')) or https_list(record.get('ipadScreenshotUrls')))[:MAX_SHOTS]
    if shots:
        fields['screenshotURLs'] = shots
        fields['screenshots'] = list(shots)
    text = str(record.get('description') or '').strip()
    if text:
        if len(text) > MAX_DESCRIPTION:
            text = text[:MAX_DESCRIPTION].rsplit(' ', 1)[0] + '…'
        fields['localizedDescription'] = text
    genre = str(record.get('primaryGenreName') or '').casefold()
    if genre:
        fields['category'] = GENRES.get(genre, 'other')
        if fields['category'] == 'games':
            fields['_category'] = 'Games'
    return fields


def make_enricher(name, log):
    def enrich(action, bundle, current):
        log['ipaName'] = current.get('name', '')
        record = find_on_app_store(bundle, [name, current.get('name', '')]) if bundle else None
        if not record:
            log['appStore'] = 'ما لقيته بالآب ستور — الصور بقت فارغة'
            return {}
        log['appStore'] = (record.get('trackViewUrl') or '').split('?')[0] or record.get('trackName', '')
        fields = from_app_store(record)
        if action == 'edit':  # already in the source: only fill what is missing
            fields = {k: v for k, v in fields.items() if not current.get(k)}
        return fields
    return enrich


def summary(report, log):
    path = os.environ.get('GITHUB_STEP_SUMMARY')
    if not path:
        return
    lines = ['## ➕ إضافة تطبيق', '']
    if report.get('error'):
        lines += ['❌ **ما انضاف، والسورس ما تغيّر.**', '', '<pre>' + html.escape(report['error']) + '</pre>']
    else:
        app = report.get('savedRule', {}).get('patch', {})
        lines += ['**' + ('تم التحديث ✅' if report['action'] == 'edit' else 'تمت الإضافة ✅') + '**', '']
        if app.get('iconURL'):
            lines += ['<img src="' + html.escape(app['iconURL']) + '" width="96">', '']
        rows = [('الاسم', app.get('name', '')), ('الإصدار', app.get('version', '')),
                ('المعرّف', app.get('bundleIdentifier', '')), ('الآب ستور', log.get('appStore', '—')),
                ('عدد التطبيقات', '{} ← {}'.format(report.get('before'), report.get('after')))]
        lines += ['| | |', '|---|---|'] + ['| {} | {} |'.format(k, html.escape(str(v)).replace('|', '¦')) for k, v in rows]
        shots = app.get('screenshotURLs') or []
        if shots:
            lines += ['', ' '.join('<img src="' + html.escape(s) + '" height="200">' for s in shots[:5])]
    with open(path, 'a', encoding='utf-8') as f:
        f.write('\n'.join(lines) + '\n')


def main():
    root = Path(__file__).resolve().parent
    log = {}
    try:
        url = clean_url(env('URL'))
        name = env('NAME')
        updates = {'downloadURL': url}
        if name:
            updates['name'] = name
        if clean_description(env('DESCRIPTION')):
            updates['localizedDescription'] = clean_description(env('DESCRIPTION')).replace('\\n', '\n')
        source = json.loads((root / 'ipastrong.json').read_bytes())
        if any(a.get('downloadURL') == url for a in source['apps']):
            updates.pop('downloadURL')
            action, target = 'edit', url
        else:
            action, target = 'add', ''
        try:
            report = manager.execute(root, action, target, updates, enrich=make_enricher(name, log))
        except ValueError as error:
            if action != 'edit' or 'No changes supplied' not in str(error):
                raise
            print('الرابط موجود أصلًا بالسورس وما في شي جديد يتحدّث.')
            return
    except (ValueError, OSError) as error:
        report = {'error': str(error), 'written': False}
        summary(report, log)
        raise SystemExit('ما انضاف (السورس ما تغيّر): ' + str(error)[:400])
    summary(report, log)
    app = report.get('savedRule', {}).get('patch', {})
    print(json.dumps({'action': report['action'], 'name': app.get('name'), 'version': app.get('version'),
                      'bundle': app.get('bundleIdentifier'), 'appStore': log.get('appStore', ''),
                      'apps': report.get('after')}, ensure_ascii=False))


if __name__ == '__main__':
    main()
