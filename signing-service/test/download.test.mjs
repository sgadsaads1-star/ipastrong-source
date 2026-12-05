import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
process.env.ZSIGN_BIN = new URL('./bin/fake-zsign.cjs', import.meta.url).pathname;
process.env.MAX_BODY_MB = '2';
const { createServer, parseRange } = await import('../src/server.js');

const listen = () => { const s = createServer(); return new Promise(r => s.listen(0, () => r(s))); };
function req(server, path, { method = 'GET', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({ port: server.address().port, path, method, headers }, res => {
      const b = []; res.on('data', c => b.push(c)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(b) }));
    });
    r.on('error', reject); r.end();
  });
}
async function sign(server) {
  const boundary = 'TB1';
  const parts = [['bundleId', 'com.example.app'], ['password', 'secret']].map(([n, v]) => `--${boundary}\r\nContent-Disposition: form-data; name="${n}"\r\n\r\n${v}\r\n`);
  const files = [['ipa', 'a.ipa', 'PK\x03\x04xx'], ['p12', 'c.p12', 'p'], ['profile', 'p.mobileprovision', '<plist/>']]
    .map(([n, f, v]) => `--${boundary}\r\nContent-Disposition: form-data; name="${n}"; filename="${f}"\r\n\r\n${v}\r\n`);
  const body = Buffer.from(parts.join('') + files.join('') + `--${boundary}--\r\n`, 'latin1');
  const r = await new Promise((resolve, reject) => {
    const q = http.request({ port: server.address().port, path: '/sign', method: 'POST', headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } }, res => {
      const b = []; res.on('data', c => b.push(c)); res.on('end', () => resolve(JSON.parse(Buffer.concat(b))));
    });
    q.on('error', reject); q.end(body);
  });
  return `/dl/${/\/m\/([0-9a-f]{32})\.plist/.exec(r.manifestURL)[1]}/app.ipa`;
}

test('parseRange', () => {
  assert.equal(parseRange(undefined, 10), null);
  assert.deepEqual(parseRange('bytes=2-5', 10), { start: 2, end: 5 });
  assert.deepEqual(parseRange('bytes=4-', 10), { start: 4, end: 9 });
  assert.deepEqual(parseRange('bytes=-3', 10), { start: 7, end: 9 });
  assert.deepEqual(parseRange('bytes=8-100', 10), { start: 8, end: 9 });
  for (const bad of ['bytes=10-', 'bytes=5-2', 'bytes=-', 'items=0-1', 'bytes=0-1,3-4', 'bytes=-0']) assert.equal(parseRange(bad, 10), false, bad);
});

test('download supports HEAD and resume, and only complete downloads count', async () => {
  const server = await listen();
  try {
    const dl = await sign(server);
    const full = await req(server, dl);
    assert.equal(full.status, 200); assert.equal(full.headers['accept-ranges'], 'bytes');
    const whole = full.body.toString();
    for (let i = 0; i < 3; i++) {
      const h = await req(server, dl, { method: 'HEAD' });
      assert.equal(h.status, 200); assert.equal(Number(h.headers['content-length']), whole.length); assert.equal(h.body.length, 0);
    }
    // جزء من النص ما ينحسب
    const part = await req(server, dl, { headers: { range: 'bytes=0-2' } });
    assert.equal(part.status, 206); assert.equal(part.body.toString(), whole.slice(0, 3));
    assert.equal(part.headers['content-range'], `bytes 0-2/${whole.length}`);
    const bad = await req(server, dl, { headers: { range: 'bytes=999-' } });
    assert.equal(bad.status, 416);
    // الاستكمال لآخر الملف = التنزيل الثاني، وبعده الرابط ينتهي
    const rest = await req(server, dl, { headers: { range: 'bytes=3-' } });
    assert.equal(rest.status, 206); assert.equal(rest.body.toString(), whole.slice(3));
    assert.equal((await req(server, dl)).status, 404);
  } finally { server.close(); }
});

test('an interrupted download does not use up the link', async () => {
  const server = await listen();
  try {
    process.env.FAKE_ZSIGN_PAD_MB = '32';
    const dl = await sign(server).finally(() => { delete process.env.FAKE_ZSIGN_PAD_MB; });
    for (let i = 0; i < 3; i++) {
      await new Promise(resolve => {
        const r = http.get({ port: server.address().port, path: dl }, res => { res.destroy(); resolve(); });
        r.on('error', resolve);
      });
    }
    await new Promise(r => setTimeout(r, 50));
    const ok = await req(server, dl);
    assert.equal(ok.status, 200); assert.equal(ok.body.length, Number(ok.headers['content-length']));
  } finally { server.close(); }
});
