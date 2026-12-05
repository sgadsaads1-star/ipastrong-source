import { execFile } from 'node:child_process';
import { readdir, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

const BUNDLE_RE = /^[A-Za-z0-9][A-Za-z0-9.-]{0,154}$/;
const VERSION_RE = /^[0-9A-Za-z.\-]{1,32}$/;
const on = v => v === '1' || v === 'true' || v === 'on';

/* يحوّل حقول الطلب إلى خيارات zsign. كل قيمة تُفحص قبل تمريرها (لا shell، execFile فقط). */
export function zsignOptions(fields) {
  const extra = [];
  const bad = reason => { const e = new Error(reason); e.code = 'bad_option'; e.reason = reason; throw e; };
  const newId = String(fields.newBundleId || '').trim();
  if (newId) { if (!BUNDLE_RE.test(newId)) bad('bad_bundle_id'); extra.push('-b', newId); }
  const newName = String(fields.newName || '').trim();
  if (newName) { if (newName.length > 64 || /[\0\n\r]/.test(newName)) bad('bad_name'); extra.push('-n', newName); }
  const newVersion = String(fields.newVersion || '').trim();
  if (newVersion) { if (!VERSION_RE.test(newVersion)) bad('bad_version'); extra.push('-r', newVersion); }
  const minOS = String(fields.minOS || '').trim();
  if (minOS) { if (!/^\d{1,2}(\.\d{1,2}){0,2}$/.test(minOS)) bad('bad_min_os'); extra.push('-M', minOS); }
  if (on(fields.enableDocs)) extra.push('-S');
  if (on(fields.rmExtensions)) extra.push('-E');
  if (on(fields.rmWatch)) extra.push('-W');
  if (on(fields.rmUISD)) extra.push('-U');
  if (on(fields.rmProvision)) extra.push('-R');
  return { extra, newId, newName, newVersion, weak: on(fields.weak) };
}

function run(bin, args) {
  return new Promise((resolve, reject) => execFile(bin, args, { timeout: 60000 }, err => err ? reject(err) : resolve()));
}
async function findDylibs(dir, out = []) {
  for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) await findDylibs(p, out);
    else if (e.isFile() && e.name.endsWith('.dylib')) out.push(p);
  }
  return out;
}

/* يكتب ملفات الحقن (dylib مباشرةً، و deb يفكّه ويطلع منه dylib) ويرجّع خيارات -l */
export async function injectArgs(list = [], dir, weak = false) {
  const args = [];
  let i = 0;
  for (const f of list.slice(0, 12)) {
    const name = path.basename(f.filename || 'x').toLowerCase();
    const target = path.join(dir, `inj-${i++}`);
    if (name.endsWith('.dylib')) {
      const p = target + '.dylib'; await writeFile(p, f.data); args.push('-l', p);
    } else if (name.endsWith('.deb')) {
      const debPath = target + '.deb'; const outDir = target + '-x';
      await writeFile(debPath, f.data); await mkdir(outDir, { recursive: true });
      try { await run(process.env.DPKG_DEB_BIN || 'dpkg-deb', ['-x', debPath, outDir]); } catch { const e = new Error('bad_deb'); e.code = 'bad_option'; e.reason = 'bad_deb'; throw e; }
      for (const p of await findDylibs(outDir)) args.push('-l', p);
    } else { const e = new Error('bad_inject'); e.code = 'bad_option'; e.reason = 'bad_inject_file'; throw e; }
  }
  if (args.length && weak) args.push('-w');
  return args;
}

/* رسالة IPA Strong الترحيبية: تُحقن تلقائياً بكل تطبيق إذا WELCOME_DYLIB يشير لملف موجود.
   المستخدم يقدر يطفيها بإرسال noWelcome=1. */
export function welcomeArgs(fields = {}, file = process.env.WELCOME_DYLIB) {
  if (!file || on(fields.noWelcome) || !existsSync(file)) return [];
  return ['-l', file];
}
