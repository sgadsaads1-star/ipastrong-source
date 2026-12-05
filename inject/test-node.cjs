// node inject/test-node.cjs in.ipa a.dylib out.ipa  — نفس كود الصفحة، للاختبار
const fs = require('fs'); const path = require('path');
const { injectIPA } = require('./ipa-inject.js');
const { openAsBlob } = require('fs');
(async () => {
  const [ipa, dylib, out] = process.argv.slice(2);
  const file = await openAsBlob(ipa);
  const r = await injectIPA(file, [{ name: path.basename(dylib), bytes: new Uint8Array(fs.readFileSync(dylib)) }], s => console.error(s));
  const ws = fs.createWriteStream(out);
  for await (const c of r.blob.stream()) ws.write(c);
  await new Promise(res => ws.end(res));
  console.log(JSON.stringify(r.info));
})().catch(e => { console.error('ERR', e.message); process.exit(2); });
