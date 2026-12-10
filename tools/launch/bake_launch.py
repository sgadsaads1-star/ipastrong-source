#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""يحقن شاشة إقلاع (LaunchScreen.storyboardc مكمبايلة) داخل IPA، ويضبط Info.plist.

    python3 tools/launch/bake_launch.py \
        --ipa COD4iOS-IPAStrong.ipa \
        --storyboardc build/LaunchScreen.storyboardc \
        --name LaunchScreen \
        --out COD4iOS-IPAStrong-splash.ipa

الـ storyboardc لازم تنبني بـ ibtool على ماك (انظر .github/workflows/bake-launch.yml).
الناتج غير موقّع — وقّعه بعدها بـ ESign / Feather / zsign.
"""
import argparse
import plistlib
import sys
import zipfile
from pathlib import Path


def find_app(names):
    for n in names:
        if n.startswith("Payload/") and "/" in n[len("Payload/"):]:
            top = "Payload/" + n[len("Payload/"):].split("/")[0]
            if top.endswith(".app"):
                return top
    raise SystemExit("ما لقيت Payload/*.app داخل الـ IPA")


def build(ipa_in, storyboardc, ipa_out, name="LaunchScreen"):
    sb = Path(storyboardc)
    if not sb.is_dir():
        raise SystemExit(f"مجلد الـ storyboardc مو موجود: {sb}")
    sb_files = [p for p in sb.rglob("*") if p.is_file()]
    if not sb_files:
        raise SystemExit("الـ storyboardc فاضي")

    zin = zipfile.ZipFile(ipa_in, "r")
    names = zin.namelist()
    app = find_app(names)
    # شاشة الإقلاع تنحط بـ Base.lproj داخل الحزمة
    dest_prefix = f"{app}/Base.lproj/{name}.storyboardc"

    info_name = f"{app}/Info.plist"
    info = plistlib.loads(zin.read(info_name))
    info["UILaunchStoryboardName"] = name
    info.pop("UILaunchScreen", None)   # الفاضية تتغلّب على الـ storyboard بوقت التشغيل
    new_info = plistlib.dumps(info)

    # لا تكرّر لو انحقنت من قبل
    skip = {n for n in names if n.startswith(dest_prefix + "/")}

    with zipfile.ZipFile(ipa_out, "w", zipfile.ZIP_DEFLATED) as zout:
        for item in zin.infolist():
            if item.filename in skip:
                continue
            data = new_info if item.filename == info_name else zin.read(item.filename)
            # احفظ نفس نوع الضغط للأصل
            zi = zipfile.ZipInfo(item.filename, date_time=item.date_time)
            zi.external_attr = item.external_attr
            zi.compress_type = item.compress_type
            zi.create_system = item.create_system
            zout.writestr(zi, data)
        # أضف ملفات الـ storyboardc
        added = []
        for p in sorted(sb_files):
            rel = p.relative_to(sb).as_posix()
            arc = f"{dest_prefix}/{rel}"
            zout.writestr(arc, p.read_bytes())
            added.append(arc)
    zin.close()

    return {
        "app": app,
        "launchStoryboard": name,
        "storyboardcDest": dest_prefix,
        "filesAdded": added,
        "removedUILaunchScreen": True,
        "out": ipa_out,
    }


def main(argv=None):
    ap = argparse.ArgumentParser(description="حقن شاشة إقلاع داخل IPA")
    ap.add_argument("--ipa", required=True)
    ap.add_argument("--storyboardc", required=True, help="مجلد LaunchScreen.storyboardc المكمبايل")
    ap.add_argument("--name", default="LaunchScreen")
    ap.add_argument("--out", required=True)
    a = ap.parse_args(argv)
    import json
    print(json.dumps(build(a.ipa, a.storyboardc, a.out, a.name), ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
