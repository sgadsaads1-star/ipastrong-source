"""روابط IPA محقونة برسالة IPA Strong (يديرها tools/inject/batch.py و injected.json).

كل الصيانة تشتغل على الروابط الأصلية: unapply يرجّعها عند القراءة، و apply يبدّلها
بالروابط المحقونة بآخر خطوة قبل النشر. هيچ قواعد المالك، كشف التكرار وفحص الروابط
ما تتأثر، وإذا انشال injected.json كل شي يرجع للأصل تلقائياً.
"""
import json
from pathlib import Path

FILE = 'injected.json'


def load(root):
    path = Path(root) / FILE
    if not path.exists():
        return {}
    data = json.loads(path.read_text(encoding='utf-8'))
    apps = data.get('apps') if isinstance(data, dict) else None
    if not isinstance(apps, dict):
        raise ValueError('Invalid injected.json')
    return {k: v for k, v in apps.items()
            if isinstance(v, dict) and isinstance(v.get('url'), str) and v['url'].startswith('https://')
            and type(v.get('size')) is int and isinstance(v.get('sha256'), str)}


def _swap(item, entry, to_injected, is_version=False):
    """على مستوى التطبيق: size و sha256 دائماً للنسخة المحقونة (المثبّت يتحقق منها).
    على مستوى الإصدارات: نغيّر بس الحقول الموجودة أصلاً، حتى الرجوع يكون مطابق."""
    item['downloadURL'] = entry['url'] if to_injected else entry['_orig']
    for key, orig in (('size', 'origSize'), ('sha256', 'origSha256')):
        if is_version and key not in item:
            continue
        if to_injected:
            item[key] = entry[key]
        elif entry.get(orig) is None:
            item.pop(key, None)
        else:
            item[key] = entry[orig]


def _walk(source, lookup, to_injected):
    changed = 0
    for app in source.get('apps', []):
        hit = lookup.get(app.get('downloadURL'))
        if hit:
            _swap(app, hit, to_injected); changed += 1
        for version in app.get('versions') or []:
            if isinstance(version, dict):
                hit = lookup.get(version.get('downloadURL'))
                if hit:
                    _swap(version, hit, to_injected, is_version=True)
    return changed


def apply(source, root):
    """الأصلي ← المحقون (آخر خطوة قبل النشر)."""
    mapping = load(root)
    return _walk(source, mapping, True)


def unapply(source, root):
    """المحقون ← الأصلي (أول خطوة بعد قراءة المصدر المنشور)."""
    mapping = load(root)
    reverse = {v['url']: dict(v, _orig=k) for k, v in mapping.items()}
    return _walk(source, reverse, False)
