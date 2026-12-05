import { execFile } from 'node:child_process';

/* استدعاء zsign مرة واحدة فقط. أي تجاوز للمهلة يقتل العملية.
   extra: خيارات إضافية جاهزة (مثل -b و -n و -l) تُبنى في options.mjs */
export function runZsign({ ipa, p12, password, profile, out, extra = [], bin = process.env.ZSIGN_BIN || 'zsign', timeoutMs = 300000 }) {
  return new Promise((resolve, reject) => {
    const args = ['-k', p12, '-p', password, '-m', profile, '-o', out, '-z', '1', ...extra, ipa];
    const child = execFile(bin, args, { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) return reject(Object.assign(new Error('zsign_failed'), { stdout, stderr }));
      resolve({ stdout, stderr });
    });
    child.on('error', reject);
  });
}

/* فحص الشهادة (OCSP من Apple) عبر zsign -C */
export function checkCert({ p12, password, profile, bin = process.env.ZSIGN_BIN || 'zsign', timeoutMs = 30000 }) {
  return new Promise(resolve => {
    execFile(bin, ['-C', '-k', p12, '-p', password, '-m', profile], { timeout: timeoutMs, maxBuffer: 1024 * 1024 }, (err, stdout = '', stderr = '') => {
      const text = String(stdout) + '\n' + String(stderr);
      const pick = k => (new RegExp('>>> ' + k + ':\\t([^\\n]*)').exec(text) || [])[1]?.trim() || '';
      const ocsp = pick('OCSP');
      const status = /^Valid/i.test(ocsp) ? 'valid' : /REVOKED/i.test(ocsp) ? 'revoked' : (err && !ocsp) ? 'error' : 'unknown';
      resolve({ status, name: pick('Name'), team: pick('Team'), type: pick('Type'), revoked: pick('Revoked'), detail: pick('Detail') });
    });
  });
}
