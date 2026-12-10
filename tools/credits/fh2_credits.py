#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""حزمة حقوق IPA Strong لأي IPA (مبنية لـ FH2). مكتبة بايثون القياسية فقط.

    python3 tools/credits/fh2_credits.py \
        --ipa FH2.ipa --dylib tweaks/credits/build/IPAStrongCredits.dylib \
        --out FH2-IPAStrong.ipa

تسوّي، بترتيب، كل نقاط الحماية اللي تنكتب داخل الملفات:

  (5) حماية ضد الحذف : تحقن المكتبة غير-weak (LC_LOAD_DYLIB). إذا انشالت من
                        Frameworks، dyld يرفض تشغيل التطبيق — ما يفتح.
  (4) الاسم داخل الملف التنفيذي : مسار تحميل المكتبة يحمل اسمك، فينكتب حرفياً
                        داخل أوامر تحميل الـ fh2 (يبين بـ `strings fh2` و otool -L).
  (4/3) Info.plist : NSHumanReadableCopyright + قاموس IPAStrongCredits (الاسم،
                        المطور، القناة، الحقوق بالعربي) — يبين بشاشة معلومات التطبيق.
  (4) ملف CREDITS : يُكتب Payload/<App>.app/CREDITS و CREDITS.txt باسمك وحقوقك.
  (3) وصف التطبيق : ترويسة حقوق تُضاف فوق fh2_default.toml (يقرأه المستخدم بالـ Files).

الناتج غير موقّع — وقّعه بعدها بـ ESign / Feather / zsign مثل العادة.
التعمية/الـ anti-tamper (6) داخل المكتبة نفسها، مو هنا.
"""
import argparse
import json
import os
import plistlib
import sys
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools" / "inject"))
import ipa_inject as II  # noqa: E402

DYLIB_NAME = "IPAStrongCredits.dylib"

# هوية الحقوق — مصدرها نفس gen_credits.py حتى تتطابق مع المكتبة.
IDENTITY = {
    "brand": "IPA Strong",
    "dev": "yk5y5",
    "channel": "ipastrong",
    "copyright": "© IPA Strong — @yk5y5 — t.me/ipastrong",
    "rights_ar": "جميع الحقوق محفوظة لـ IPA Strong",
}

CREDITS_TEXT = (
    "==================================================\n"
    "  {brand}\n"
    "  {rights_ar}\n"
    "  {copyright}\n"
    "==================================================\n"
    "\n"
    "المطوّر / Developer : @{dev}\n"
    "القناة / Channel    : @{channel}  (t.me/{channel})\n"
    "\n"
    "هذه النسخة مقدّمة لك من {brand}.\n"
    "حقوق التهيئة والتحضير محفوظة. اللعبة نفسها ملك أصحابها.\n"
)

TOML_HEADER = (
    "# ==================================================\n"
    "# {brand}  —  {rights_ar}\n"
    "# {copyright}\n"
    "# المطوّر: @{dev}   |   القناة: @{channel} (t.me/{channel})\n"
    "# هذه النسخة مقدّمة لك من {brand}. حقوق التهيئة محفوظة.\n"
    "# ==================================================\n"
)


def _read_entry_by_name(f, entries, name):
    for e in entries:
        if e.name == name:
            return II.read_entry(f, e), e
    return None, None


def _port_by(port_by):
    # افتراضياً اسم العلامة بالأحرف الكبيرة بدون مسافات (IPA Strong -> IPASTRONG)
    return port_by or IDENTITY["brand"].upper().replace(" ", "")


def patch_plist(info: dict, port_by=None, game=None) -> dict:
    ident = {k: v.format(**IDENTITY) if isinstance(v, str) else v for k, v in IDENTITY.items()}
    info["NSHumanReadableCopyright"] = IDENTITY["copyright"]
    credits = {
        "brand": IDENTITY["brand"],
        "developer": "@" + IDENTITY["dev"],
        "channel": "@" + IDENTITY["channel"],
        "channelURL": "https://t.me/" + IDENTITY["channel"],
        "rights": IDENTITY["rights_ar"],
        "copyright": IDENTITY["copyright"],
        "portBy": "iOS Port by " + _port_by(port_by),
    }
    if game:
        credits["game"] = game   # إسناد اللعبة لأصحابها (مثل سطر أسفل الصورة)
    info["IPAStrongCredits"] = credits
    return info


def build(ipa_in, dylib, ipa_out, inject_dylib=True, port_by=None, game=None):
    text = {k: v for k, v in IDENTITY.items()}
    credits_body = CREDITS_TEXT.format(**text)
    # أسطر البورت واللعبة (مثل الصورة: "iOS PORT BY IPASTRONG" + حقوق اللعبة)
    credits_body += "\niOS Port by {}\n".format(_port_by(port_by))
    if game:
        credits_body += game.rstrip() + "\n"
    credits = credits_body.encode("utf-8")
    toml_hdr = TOML_HEADER.format(**text).encode("utf-8")

    # (5)+(4) حقن المكتبة غير-weak، واسم المكتبة يحمل الهوية فينكتب داخل الملف التنفيذي.
    #         (مسار التحميل = @executable_path/Frameworks/IPAStrongCredits.dylib)
    # وضع no-dylib: ما نحقن شي، بس نكتب الحقوق داخل الملفات (plist + CREDITS + toml).
    if inject_dylib:
        tmp = ipa_out + ".inj"
        r = II.inject(ipa_in, dylib, tmp, DYLIB_NAME, weak=False)
        src = tmp
    else:
        tmp = None
        r = {"app": None, "loadPath": None, "alreadyInjected": None}
        src = ipa_in

    # نعدّل Info.plist و toml و نضيف CREDITS، بإعادة بناء الـ zip.
    with open(src, "rb") as f:
        entries, _ = II.read_central(f)
        app_dir, exe_entry, info = II.find_app(entries, f)

        info = patch_plist(info, port_by=port_by, game=game)
        new_info = plistlib.dumps(info)

        # toml: أضف الترويسة فوقه إذا موجود
        toml_name = f"{app_dir}/fh2_default.toml"
        toml_data, toml_e = _read_entry_by_name(f, entries, toml_name)
        new_toml = (toml_hdr + b"\n" + toml_data) if toml_data is not None else None

        info_name = f"{app_dir}/Info.plist"
        credits_names = [f"{app_dir}/CREDITS", f"{app_dir}/CREDITS.txt"]

        replace = {info_name: new_info}
        if new_toml is not None:
            replace[toml_name] = new_toml

        written = []
        out_tmp = ipa_out + ".part"
        with open(out_tmp, "wb") as out:
            for e in sorted(entries, key=lambda x: x.offset):
                if e.name in credits_names:
                    continue  # نسخة قديمة
                off = out.tell()
                if e.name in replace:
                    ne, nd = II._new_entry(e.name, replace[e.name], e.eattr, like=e)
                    out.write(II._local_header(ne)); out.write(nd)
                    written.append((ne, off))
                else:
                    II._copy_range(f, out, e.offset, e.end)
                    written.append((e, off))
            # أضف ملفات CREDITS
            for cn in credits_names:
                off = out.tell()
                ce, cd = II._new_entry(cn, credits, (0o100644 << 16))
                out.write(II._local_header(ce)); out.write(cd)
                written.append((ce, off))
            cd_off = out.tell()
            for e, o in written:
                out.write(II._central_record(e, o))
            cd_size = out.tell() - cd_off
            n = len(written)
            if n >= 0xFFFF or cd_off >= II.U32 or cd_size >= II.U32:
                z64 = out.tell()
                out.write(II.struct.pack('<4sQHHIIQQQQ', b'PK\x06\x06', 44, 45, 45, 0, 0, n, n, cd_size, cd_off))
                out.write(II.struct.pack('<4sIQI', b'PK\x06\x07', 0, z64, 1))
                out.write(II.struct.pack('<4sHHHHIIH', b'PK\x05\x06', 0, 0, 0xFFFF, 0xFFFF, II.U32, II.U32, 0))
            else:
                out.write(II.struct.pack('<4sHHHHIIH', b'PK\x05\x06', 0, 0, n, n, cd_size, cd_off, 0))
        os.replace(out_tmp, ipa_out)
    if tmp:
        os.remove(tmp)

    r.update({
        "mode": "dylib" if inject_dylib else "credits-only (no dylib)",
        "size": os.path.getsize(ipa_out),
        "sha256": II.sha256_file(ipa_out),
        "dylibInjected": inject_dylib,
        "hardLinked": inject_dylib,
        "plistCopyright": info["NSHumanReadableCopyright"],
        "creditsFiles": credits_names,
        "tomlHeader": new_toml is not None,
    })
    return r


def main(argv=None):
    ap = argparse.ArgumentParser(description="حزمة حقوق IPA Strong لملف IPA")
    ap.add_argument("--ipa", required=True)
    ap.add_argument("--dylib", help="مطلوب إلا مع --no-dylib")
    ap.add_argument("--out", required=True)
    ap.add_argument("--no-dylib", action="store_true",
                    help="بدون أي حقن: بس الحقوق داخل الملفات (Info.plist + CREDITS + toml)")
    ap.add_argument("--port-by", default=None,
                    help="اسم ناشر البورت (افتراضي: IPASTRONG) — يظهر كـ 'iOS Port by ...'")
    ap.add_argument("--game", default=None,
                    help="سطر إسناد اللعبة لأصحابها، مثل: 'Call of Duty 4 © Activision. Requires your own legally owned game files.'")
    a = ap.parse_args(argv)
    if not a.no_dylib and not a.dylib:
        ap.error("--dylib مطلوب (أو استخدم --no-dylib)")
    try:
        r = build(a.ipa, a.dylib, a.out, inject_dylib=not a.no_dylib,
                  port_by=a.port_by, game=a.game)
    except II.InjectError as e:
        print("فشل:", e, file=sys.stderr)
        return 2
    print(json.dumps(r, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
