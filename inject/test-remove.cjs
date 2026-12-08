// node inject/test-remove.cjs in.ipa out.ipa [inject.dylib]
// يفحص الدايلبات، يشيل المشبوهة (نفس اختيار الصفحة التلقائي)، ويحقن الملف الاختياري.
const fs = require('fs'); const path = require('path');
const { scanIPA, processIPA } = require('./ipa-inject.js');
(async () => {
  const [ipa, out, add] = process.argv.slice(2);
  const file = await fs.openAsBlob(ipa);
  const scan = await scanIPA(file);
  console.log(JSON.stringify(scan.dylibs.map(d => ({ name: d.name, suspect: !!d.suspect, reason: d.reason || '', links: d.links }))));
  const remove = scan.dylibs.filter(d => d.suspect).map(d => d.name);
  const inject = add ? [{ name: path.basename(add), bytes: new Uint8Array(fs.readFileSync(add)) }] : [];
  const r = await processIPA(file, { remove, inject });
  const ws = fs.createWriteStream(out);
  for await (const c of r.blob.stream()) ws.write(c);
  await new Promise(res => ws.end(res));
  console.log(JSON.stringify(r.info));
})().catch(e => { console.error('ERR', e.message); process.exit(2); });
