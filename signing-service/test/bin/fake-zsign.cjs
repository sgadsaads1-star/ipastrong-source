#!/usr/bin/env node
const fs = require('fs');
const a = process.argv.slice(2);
const get = f => a[a.indexOf(f) + 1];
const pass = get('-p');
if (a.includes('-C')) {
  if (pass === 'WRONG') { console.log('>>> OCSP:\tError'); process.exit(1); }
  console.log('>>> Name:\tiPhone Distribution: Test\n>>> Team:\tABCDE12345\n>>> OCSP:\tValid (ocsp.apple.com)');
  process.exit(0);
}
if (pass === 'WRONG') { console.error('invalid password'); process.exit(1); }
// للاختبار: عدّاد مرات التشغيل وتأخير يحاكي توقيع بطيء
if (process.env.FAKE_ZSIGN_COUNT) fs.appendFileSync(process.env.FAKE_ZSIGN_COUNT, 'x');
if (process.env.FAKE_ZSIGN_DELAY_MS) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(process.env.FAKE_ZSIGN_DELAY_MS));
fs.writeFileSync(get('-o'), 'SIGNED:' + fs.readFileSync(get('-k')).length);
// للاختبار: ملف ناتج كبير حتى نگدر نقطع التنزيل بالنص
if (process.env.FAKE_ZSIGN_PAD_MB) fs.appendFileSync(get('-o'), Buffer.alloc(Number(process.env.FAKE_ZSIGN_PAD_MB) << 20));
// تسجيل الخيارات للاختبار
if (process.env.FAKE_ZSIGN_LOG) fs.writeFileSync(process.env.FAKE_ZSIGN_LOG, JSON.stringify(a));
