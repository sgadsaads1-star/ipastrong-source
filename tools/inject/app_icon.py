#!/usr/bin/env python3
"""يبدّل أيقونة تطبيق جاهز (والاسم اللي يطلع تحت الأيقونة اختيارياً).

    python3 tools/inject/app_icon.py in.ipa out.ipa --icons tools/inject/icons/cinemana [--name "سينمانا"]

مجلد الأيقونات فيه ملفات PNG بأسماء مثل AppIconSB60x60@2x.png و AppIconSB76x76@2x~ipad.png.
تنضاف داخل التطبيق، و Info.plist يصير يأشّر عليها (CFBundleIconFiles) ويشيل CFBundleIconName،
حتى iOS ياخذ الأيقونة الجديدة بدل اللي داخل Assets.car. الناتج غير موقّع.
"""
import argparse
import os
import plistlib
import re
import sys
import zipfile


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('src')
    ap.add_argument('dst')
    ap.add_argument('--icons', required=True)
    ap.add_argument('--name', default='')
    a = ap.parse_args()
    files = sorted(f for f in os.listdir(a.icons) if f.endswith('.png'))
    if not files:
        raise SystemExit('ما اكو أيقونات PNG بالمجلد')
    stems = lambda pred: sorted({re.sub(r'(@\dx)?(~ipad)?\.png$', '', f) for f in files if pred(f)})
    iphone = stems(lambda f: '~ipad' not in f)
    ipad = stems(lambda f: True)
    zin = zipfile.ZipFile(a.src)
    plist_name = next(x for x in zin.namelist() if x.startswith('Payload/') and x.endswith('.app/Info.plist') and x.count('/') == 2)
    app_dir = plist_name.rsplit('/', 1)[0] + '/'
    info = plistlib.loads(zin.read(plist_name))
    info['CFBundleIcons'] = {'CFBundlePrimaryIcon': {'CFBundleIconFiles': iphone}}
    info['CFBundleIcons~ipad'] = {'CFBundlePrimaryIcon': {'CFBundleIconFiles': ipad}}
    info.pop('CFBundleIconFile', None)
    info.pop('CFBundleIconFiles', None)
    if a.name:
        info['CFBundleDisplayName'] = a.name
    with zipfile.ZipFile(a.dst, 'w', allowZip64=True) as zout:
        for item in zin.infolist():
            if item.filename in {app_dir + f for f in files}:
                continue
            data = zin.read(item)
            if item.filename == plist_name:
                data = plistlib.dumps(info, fmt=plistlib.FMT_BINARY)
            zout.writestr(item, data, compress_type=item.compress_type)
        for f in files:
            with open(os.path.join(a.icons, f), 'rb') as fh:
                zout.writestr(app_dir + f, fh.read(), compress_type=zipfile.ZIP_DEFLATED)
    print('icons:', iphone, ipad, '| name:', info.get('CFBundleDisplayName'))
    print('OK:', a.dst)


if __name__ == '__main__':
    sys.exit(main())
