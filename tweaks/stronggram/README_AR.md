# StrongGram

نسخة إنستغرام معدّلة من IPA Strong (سجاد).

- مبنية على [SCInsta](https://github.com/SoCuul/SCInsta) من SoCuul، برخصة GPL-3.0 (ملف `LICENSE`). أي نسخة منشورة لازم يبقى كودها متاح هنا.
- البناء: workflow **Build StrongGram** (`.github/workflows/build-stronggram.yml`) يبني `StrongGram.dylib` بـ Theos ويحقنه بإنستغرام النظيف ويرفعه على Release `stronggram`.

## شنو تغيّر عن SCInsta
- الاسم والهوية: StrongGram — by Sajjad.
- انشالت ميزات تتجاوز خصوصية المرسل:
  - حفظ الرسائل المحذوفة (`KeepDeletedMessages.x`).
  - إعادة/فتح صور ومقاطع «المشاهدة لمرة وحدة» (`VisualMsgModifier.x`، زر unlimited replay).
  - تعطيل كشف السكرين شوت بالرسائل المؤقتة.
  - تحميل وسائط الرسائل المؤقتة.
