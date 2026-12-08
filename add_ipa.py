"""Add (or update) one IPA link in the IPA Strong source, with picture, description,
screenshots, category and placement; pictures can come from the App Store.

Runs from the "Add IPA — إضافة تطبيق" workflow. Inputs come from ADD_* environment
variables. Standard library only. Nothing is written unless every check passes.

App Store linking:
  - empty            -> look the app up by the bundle ID read from the IPA
  - App Store link   -> e.g. https://apps.apple.com/sa/app/whatsapp/id310633997
  - number           -> App Store id, e.g. 310633997
  - any other text   -> search the App Store by name and take the first result
  - "no" / "لا" / "-" -> do not use the App Store
Explicit inputs (name, description, icon, screenshots, category) always win over App Store data.
"""
import html
import json
import os
from pathlib import Path
import re
import urllib.parse
import urllib.request

import add_app_from_url as importer
import manage_catalog as manager

COUNTRIES = ('sa', 'us')
# Regional editions (e.g. Garena games) are often only in their own store.
MORE_COUNTRIES = ('vn', 'th', 'id', 'ph', 'my', 'sg', 'tw', 'hk', 'kr', 'jp', 'br', 'tr', 'ru', 'in', 'ae', 'iq', 'eg', 'gb', 'de', 'fr')
MAX_SCREENSHOTS = 10
MAX_DESCRIPTION = 1500
CATEGORIES = ('games', 'entertainment', 'photo-video', 'social', 'utilities', 'lifestyle', 'developer', 'other')
GENRES = {  # App Store primaryGenreName -> AltStore category
    'games': 'games', 'entertainment': 'entertainment', 'photo & video': 'photo-video',
    'social networking': 'social', 'utilities': 'utilities', 'lifestyle': 'lifestyle',
    'developer tools': 'developer', 'music': 'entertainment', 'productivity': 'utilities',
}
OFF = {'no', 'off', 'none', '-', 'لا', 'بدون'}


def env(name):
    return os.environ.get('ADD_' + name, '').strip()


def parse_appstore(value):
    """Return (kind, value, country): kind is auto | off | id | search.
    A trailing "!" (see make_enricher) means: use it even if the IPA is another edition."""
    value = value.strip().rstrip('!').strip()
    if not value:
        return 'auto', '', None
    if value.casefold() in OFF:
        return 'off', '', None
    if value.isdigit():
        return 'id', value, None
    parts = urllib.parse.urlsplit(value)
    if parts.scheme in ('http', 'https'):
        host = (parts.hostname or '').lower()
        if host not in ('apps.apple.com', 'itunes.apple.com'):
            raise ValueError('App Store link must be from apps.apple.com')
        match = re.search(r'/id(\d+)', parts.path)
        if not match:
            raise ValueError('App Store link has no app id (…/id123456789)')
        country = re.match(r'^/([a-z]{2})/', parts.path)
        return 'id', match.group(1), country.group(1) if country else None
    return 'search', value, None


def itunes(endpoint, params):
    url = 'https://itunes.apple.com/' + endpoint + '?' + urllib.parse.urlencode(params)
    request = urllib.request.Request(url, headers={'User-Agent': 'IPA-Strong-Importer/1.0'})
    with urllib.request.urlopen(request, timeout=20) as response:
        raw = response.read(2 * 1024 * 1024 + 1)
    if len(raw) > 2 * 1024 * 1024:
        raise ValueError('App Store answer too large')
    results = json.loads(raw).get('results') or []
    return next((r for r in results if isinstance(r, dict) and r.get('kind') == 'software'), None)


def lookup(kind, value, country, bundle):
    """Find the App Store record; returns None when nothing matches."""
    if kind == 'off':
        return None
    countries = [country] if country else []
    countries += [c for c in COUNTRIES if c not in countries]
    if kind == 'auto':
        countries += [c for c in MORE_COUNTRIES if c not in countries]
    for c in countries:
        if kind == 'id':
            found = itunes('lookup', {'id': value, 'country': c, 'entity': 'software'})
        elif kind == 'search':
            found = itunes('search', {'term': value, 'country': c, 'entity': 'software', 'limit': 1})
        else:
            if not bundle:
                return None
            found = itunes('lookup', {'bundleId': bundle, 'country': c, 'entity': 'software'})
        if found:
            return found
    return None


def https_list(values):
    out = []
    for v in values:
        if isinstance(v, str) and v.startswith('https://') and v not in out:
            out.append(v)
    return out


def from_appstore(record):
    """Turn an App Store record into source fields."""
    fields = {}
    icon = record.get('artworkUrl512') or record.get('artworkUrl100') or ''
    if icon.startswith('https://'):
        # 512px artwork is enough for every installer and keeps the source light.
        fields['iconURL'] = re.sub(r'/\d+x\d+bb\.(png|jpg|jpeg|webp)$', r'/512x512bb.\1', icon)
    shots = https_list(record.get('screenshotUrls') or []) or https_list(record.get('ipadScreenshotUrls') or [])
    if shots:
        fields['screenshotURLs'] = shots[:MAX_SCREENSHOTS]
        fields['screenshots'] = shots[:MAX_SCREENSHOTS]
    text = str(record.get('description') or '').strip()
    if text:
        if len(text) > MAX_DESCRIPTION:
            text = text[:MAX_DESCRIPTION].rsplit(' ', 1)[0] + '…'
        fields['localizedDescription'] = text
    genre = str(record.get('primaryGenreName') or '').casefold()
    if genre:
        fields['category'] = GENRES.get(genre, 'other')
    return fields


def split_urls(value):
    urls = [u for u in re.split(r'[\s,،]+', value) if u]
    for u in urls:
        importer.check_url(u)
    return urls[:MAX_SCREENSHOTS]


def parse_extra(value):
    """'subtitle=text ; tint=#1E88E5 ; replace=<old IPA link>' -> {'SUBTITLE': .., 'TINT': .., 'REPLACE': ..}"""
    out = {}
    for part in re.split(r'[;؛]', value):
        if not part.strip():
            continue
        key, sep, val = part.partition('=')
        if not sep:
            # Plain text (no "=") is a short note under the name, e.g. "نسخه مهكره".
            out['SUBTITLE'] = (out.get('SUBTITLE', '') + ' ' + part.strip()).strip()
            continue
        key = key.strip().casefold()
        key = {'subtitle': 'SUBTITLE', 'عنوان': 'SUBTITLE', 'tint': 'TINT', 'color': 'TINT', 'لون': 'TINT',
               'replace': 'REPLACE', 'بدل': 'REPLACE', 'استبدال': 'REPLACE'}.get(key)
        if not key:
            raise ValueError('خانة extra تكون مثل: subtitle=نص قصير ; tint=#1E88E5 ; replace=رابط IPA القديم')
        out[key] = val.strip()
    return out


def build_updates():
    extra = parse_extra(env('EXTRA'))

    def value(name):
        return extra.get(name) or env(name)
    updates = {'downloadURL': value('URL')}
    if not updates['downloadURL']:
        raise ValueError('ضع رابط ملف IPA المباشر في خانة url')
    importer.check_url(updates['downloadURL'])
    for key, name in (('name', 'NAME'), ('subtitle', 'SUBTITLE'), ('localizedDescription', 'DESCRIPTION'), ('iconURL', 'ICON')):
        if value(name):
            # The Actions form is single-line; "\n" lets the owner write line breaks.
            updates[key] = value(name).replace('\\n', '\n') if key == 'localizedDescription' else value(name)
    if value('SCREENSHOTS'):
        shots = split_urls(value('SCREENSHOTS'))
        updates['screenshotURLs'] = shots
        updates['screenshots'] = shots
    category = value('CATEGORY')
    if category and category != 'auto':
        if category not in CATEGORIES:
            raise ValueError('Unknown category: ' + category)
        updates['category'] = category
    if value('FEATURED') == 'true':
        updates['_featured'] = True
    if value('TINT'):
        tint = value('TINT').lstrip('#')
        if not re.fullmatch(r'[0-9A-Fa-f]{6}', tint):
            raise ValueError('Tint colour must look like #1E88E5')
        updates['tintColor'] = tint.upper()
    return updates


def make_enricher(spec, log):
    force = spec.strip().endswith('!')
    kind, value, country = parse_appstore(spec)

    def enrich(action, bundle, current):
        try:
            record = lookup(kind, value, country, bundle)
        except (OSError, ValueError) as error:
            # The App Store being unreachable must not block adding the IPA.
            log['appStore'] = 'تعذّر الاتصال بالآب ستور: ' + str(error)[:200]
            return {}
        if not record:
            log['appStore'] = 'ما لقينا التطبيق بالآب ستور' if kind != 'off' else 'معطّل'
            return {}
        log['appStore'] = record.get('trackViewUrl', '').split('?')[0] or record.get('trackName', '')
        log['appStoreName'] = record.get('trackName', '')
        found = str(record.get('bundleId') or '')
        if kind in ('id', 'search') and not force and found and bundle and found.casefold() != bundle.casefold():
            # The App Store app and the IPA are different apps: most likely the wrong IPA link.
            raise ValueError(
                'ملف IPA ({}) مو نفس تطبيق الآب ستور «{}» ({}). تأكد من رابط IPA، '
                'أو اترك خانة appstore فارغة حتى يدوّر بمعرّف الملف، أو حط ! بآخر الرابط إذا نفس اللعبة '
                'بس نسخة ثانية (مثل نسخة دولة ثانية). ما تغيّر شي بالسورس.'.format(
                    bundle, record.get('trackName', ''), found))
        fields = from_appstore(record)
        if fields.get('category') == 'games':
            fields['_category'] = 'Games'
        if action == 'edit':
            # Updating an app already in the source: fill only what it is missing.
            fields = {k: v for k, v in fields.items() if not current.get(k)}
        return fields

    return enrich


def summary(report, log):
    path = os.environ.get('GITHUB_STEP_SUMMARY')
    if not path:
        return
    lines = ['## ➕ IPA Strong — إضافة تطبيق', '']
    if report.get('error'):
        lines += ['❌ **ما تمت الإضافة، والسورس ما تغيّر.**', '', '<pre>' + html.escape(report['error']) + '</pre>']
    else:
        rule = report.get('savedRule', {}).get('patch', {})
        verb = 'معاينة فقط (ما انحفظ شي)' if report.get('dryRun') else ('تم التحديث ✅' if report['action'] == 'edit' else 'تمت الإضافة ✅')
        lines += ['**' + verb + '**', '']
        icon = rule.get('iconURL', '')
        if icon:
            lines.append('<img src="' + html.escape(icon) + '" width="96" height="96">')
            lines.append('')
        rows = [('الاسم', rule.get('name', '')), ('الإصدار', rule.get('version', '')),
                ('المعرّف', rule.get('bundleIdentifier', '')), ('التصنيف', rule.get('category', '')),
                ('مميز', 'نعم' if rule.get('_featured') else 'لا'), ('الآب ستور', log.get('appStore', '—')),
                ('عدد التطبيقات', '{} ← {}'.format(report.get('before'), report.get('after')))]
        lines += ['| | |', '|---|---|'] + ['| {} | {} |'.format(k, html.escape(str(v)).replace('|', '¦').replace('\n', ' ')) for k, v in rows]
        shots = rule.get('screenshotURLs') or []
        if shots:
            lines += ['', '**الصور:**', '']
            lines.append(' '.join('<img src="' + html.escape(s) + '" height="220">' for s in shots[:6]))
        if rule.get('localizedDescription'):
            lines += ['', '**الوصف:**', '', '<pre>' + html.escape(rule['localizedDescription'][:1500]) + '</pre>']
    with open(path, 'a', encoding='utf-8') as f:
        f.write('\n'.join(lines) + '\n')


CARRY = ('name', 'localizedDescription', 'iconURL', 'screenshotURLs', 'screenshots', 'category',
         '_category', 'subtitle', 'tintColor', '_featured')


def replace_other_bundle(root, source, old_url, updates, dry, enrich):
    """The new IPA has another bundle ID: add it as a new entry that keeps the old entry's
    name, pictures and description, then delete the old entry. Add first, so a failure
    leaves the old app in place."""
    matches = [a for a in source['apps'] if a.get('downloadURL') == old_url]
    if len(matches) != 1:
        raise ValueError('replace= link matched {} apps; nothing changed.'.format(len(matches)))
    carried = dict(updates)
    for key in CARRY:
        if key not in carried and matches[0].get(key) not in (None, '', []):
            carried[key] = matches[0][key]
    report = manager.execute(root, 'add', '', carried, dry, enrich=enrich)
    if not dry:
        removed = manager.execute(root, 'delete', old_url)
        report['after'] = removed['after']
    report['replaced'] = old_url
    return report


def write_report(root, report):
    text = json.dumps(report, ensure_ascii=False, indent=2)
    (root / 'catalog-management-report.json').write_text(text + '\n', encoding='utf-8')


def main():
    root = Path(__file__).resolve().parent
    log = {}
    try:
        updates = build_updates()
        url = updates['downloadURL']
        source = json.loads((root / 'ipastrong.json').read_bytes())
        existing = [a for a in source['apps'] if a.get('downloadURL') == url]
        replace = parse_extra(env('EXTRA')).get('REPLACE', '')
        if replace and replace != url:
            # Swap the IPA of an app already in the source: same entry, new file (bundle ID is checked).
            if existing:
                raise ValueError('The new link is already in the source; remove replace= or use another link.')
            action, target = 'edit', replace
        elif existing:
            # Same link already in the source: update its presentation instead of failing.
            action, target = 'edit', url
            updates.pop('downloadURL')
        else:
            action, target = 'add', ''
        dry = env('DRY_RUN') == 'true'
        try:
            report = manager.execute(root, action, target, updates, dry, enrich=make_enricher(env('APPSTORE'), log))
        except ValueError as error:
            if not (replace and 'different bundle identifier' in str(error)):
                raise
            report = replace_other_bundle(root, source, replace, updates, dry, make_enricher(env('APPSTORE'), log))
        report['appStore'] = log.get('appStore', '')
    except (ValueError, OSError) as error:
        report = {'error': str(error), 'written': False}
        write_report(root, report)
        summary(report, log)
        raise SystemExit('Add failed; no commit was pushed: ' + str(error)[:300])
    write_report(root, report)
    summary(report, log)
    patch = report.get('savedRule', {}).get('patch', {})
    print(json.dumps({'action': report['action'], 'name': patch.get('name') or report.get('target', {}).get('name'), 'version': patch.get('version') or report.get('target', {}).get('version'),
                      'appStore': log.get('appStore', ''), 'apps': report.get('after'),
                      'written': report.get('written')}, ensure_ascii=False))


if __name__ == '__main__':
    main()
