"""تصحيح بيانات التنزيل اللي تخلّي برامج التوقيع تكول "ملف تالف".

1. الحجم (size): نصححه للحجم الحقيقي اللي شافه فحص الروابط (source-health.json)،
   بس إذا الفحص الأخير نجح ورجّع ملف IPA فعلاً.
2. البصمة (sha256): إذا الحجم الحقيقي مختلف، أكيد الملف انبدل والبصمة القديمة غلط،
   والمثبّت راح يرفض الملف. نشيلها بدل ما نخليها تكسر التثبيت.
3. الرابط: مسافات أو حروف عربية بالرابط تفشل ببعض برامج التوقيع، فنرمّزها (percent-encode).

ما ينزّل أي ملف ولا يلمس الروابط المحقونة (sha256 مالتها محسوبة من الملف نفسه).
"""
import hashlib
from urllib.parse import quote, urlsplit, urlunsplit

# أحرف آمنة بالرابط؛ % موجودة حتى الرموز المرمّزة مسبقاً ما تترمّز مرتين.
_SAFE_PATH = "/%:@!$&'()*+,;=-._~"
_SAFE_QUERY = _SAFE_PATH + '?'


def _uid(url):
    return hashlib.sha256(url.encode()).hexdigest()


def encode_url(url):
    if not isinstance(url, str) or url.isascii() and ' ' not in url and not any(ord(c) < 32 for c in url):
        return url
    p = urlsplit(url)
    return urlunsplit((p.scheme, p.netloc.encode('idna').decode() if not p.netloc.isascii() else p.netloc,
                       quote(p.path, safe=_SAFE_PATH), quote(p.query, safe=_SAFE_QUERY), quote(p.fragment, safe=_SAFE_QUERY)))


def _fix_record(record, links, injected_urls, report):
    url = record.get('downloadURL')
    if not isinstance(url, str) or url in injected_urls:
        return
    h = links.get(_uid(url)) or {}
    real = h.get('size')
    if h.get('status') != 'ok' or type(real) is not int or real <= 0 or 'size' not in record:
        return
    if record.get('size') != real:
        record['size'] = real
        report['sizeFixed'] += 1
        if record.pop('sha256', None):
            report['staleShaRemoved'] += 1


def fix_sizes(source, state, injected_urls=()):
    """قبل استبدال الروابط بالمحقونة: الحالة مفهرسة على الروابط الأصلية."""
    links = (state or {}).get('links') or {}
    injected_urls = set(injected_urls)
    report = {'sizeFixed': 0, 'staleShaRemoved': 0}
    for app in source.get('apps', []):
        _fix_record(app, links, injected_urls, report)
        for v in app.get('versions') or []:
            if isinstance(v, dict):
                _fix_record(v, links, injected_urls, report)
    return report


def encode_urls(source):
    """آخر خطوة قبل النشر."""
    n = 0
    for app in source.get('apps', []):
        for rec in [app] + [v for v in app.get('versions') or [] if isinstance(v, dict)]:
            for key in ('downloadURL', 'ipaUrl', 'ipaURL', 'downloadUrl', 'down'):
                old = rec.get(key)
                new = encode_url(old)
                if new != old:
                    rec[key] = new
                    n += 1
    return {'urlsEncoded': n}
