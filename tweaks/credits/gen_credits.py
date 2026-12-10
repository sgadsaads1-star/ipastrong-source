#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""يولّد tweaks/credits/credits_data.h — هوية الحقوق بشكل مُعمّى (مو نص صريح).

الهدف من التعمية: ما يكون بالـ dylib سترينغ صريح مثل "IPA Strong" يقدر أحد
يبدّله بمحرّر hex بسهولة. الاسم يُعاد بناؤه وقت التشغيل من بايتات مُعمّاة.

لكل قيمة حسّاسة (البراند/المطور/القناة) نخزّن نسختين مستقلتين بمفتاحين
مختلفين + بصمة SHA-256. وقت التشغيل:
  - نفك النسخة A ونتحقق من بصمتها. إذا تطابقت نستعملها.
  - إذا أحد عبث بالنسخة A (البصمة ما طابقت) نرجع للنسخة B.
عشان يمسح الاسم لازم يعدّل النسختين + البصمة بشكل متطابق — مو تعديل عابر.

غيّر الهوية من ثابت IDENTITY تحت فقط، ثم شغّل:  python3 gen_credits.py
(يستدعيه build.sh تلقائياً قبل البناء).
"""
import hashlib
import os

# ------------------------------------------------- الهوية (عدّل من هنا فقط)
IDENTITY = {
    "brand":     "IPA Strong",
    "dev":       "yk5y5",        # حساب المطور بالتلكرام (بدون @)
    "channel":   "ipastrong",    # القناة (بدون @)
    "copyright": "© IPA Strong — @yk5y5 — t.me/ipastrong",
    "rights_ar": "جميع الحقوق محفوظة لـ IPA Strong",
    "tagline":   "هذا التطبيق مقدّم لك من IPA Strong",
}

# مفاتيح التعمية (نسختان مستقلتان لكل قيمة محميّة).
KEY_A = bytes.fromhex("a3 51 7e 0c d9 46 2b 88 15 f7 60 3c 91 ea 4d 77".replace(" ", ""))
KEY_B = bytes.fromhex("5c b2 09 e4 71 38 cf 1a 86 4b d0 25 9f 63 ac 12".replace(" ", ""))


def xor(data: bytes, key: bytes) -> bytes:
    return bytes(b ^ key[i % len(key)] for i, b in enumerate(data))


def c_bytes(data: bytes) -> str:
    return ", ".join(f"0x{b:02x}" for b in data)


def emit_obf(name, text, dual=False):
    raw = text.encode("utf-8")
    sha = hashlib.sha256(raw).digest()
    out = []
    out.append(f"// {name}: {len(raw)} bytes (obfuscated)")
    out.append(f"static const unsigned char {name}_A[] = {{ {c_bytes(xor(raw, KEY_A))} }};")
    if dual:
        out.append(f"static const unsigned char {name}_B[] = {{ {c_bytes(xor(raw, KEY_B))} }};")
    out.append(f"static const unsigned char {name}_SHA[32] = {{ {c_bytes(sha)} }};")
    out.append(f"static const unsigned int  {name}_LEN = {len(raw)};")
    return "\n".join(out)


def main():
    here = os.path.dirname(os.path.abspath(__file__))
    lines = [
        "// ====== مُولّد تلقائياً بـ gen_credits.py — لا تعدّله يدوياً ======",
        "// هوية حقوق IPA Strong، مُعمّاة. الاسم يُعاد بناؤه وقت التشغيل.",
        "#ifndef IPASTRONG_CREDITS_DATA_H",
        "#define IPASTRONG_CREDITS_DATA_H",
        "",
        f"static const unsigned char IPS_KEY_A[16] = {{ {c_bytes(KEY_A)} }};",
        f"static const unsigned char IPS_KEY_B[16] = {{ {c_bytes(KEY_B)} }};",
        "",
        emit_obf("IPS_BRAND", IDENTITY["brand"], dual=True),
        "",
        emit_obf("IPS_DEV", IDENTITY["dev"], dual=True),
        "",
        emit_obf("IPS_CHAN", IDENTITY["channel"], dual=True),
        "",
        emit_obf("IPS_COPY", IDENTITY["copyright"], dual=False),
        "",
        emit_obf("IPS_RIGHTS_AR", IDENTITY["rights_ar"], dual=False),
        "",
        emit_obf("IPS_TAGLINE", IDENTITY["tagline"], dual=False),
        "",
        "#endif",
        "",
    ]
    path = os.path.join(here, "credits_data.h")
    with open(path, "w", encoding="utf-8") as f:
        f.write("\n".join(lines))
    print("wrote", path)


if __name__ == "__main__":
    main()
