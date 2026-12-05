import test from 'node:test';
import assert from 'node:assert/strict';
import { onRequestGet, validate, buildManifest } from '../functions/genPlist.js';

const LOCAL = 'http://127.0.0.1:8080/9D84DCE2-673B-4945-A8B7-DCE9C0FF644D.ipa';
const req = q => ({ request: new Request('https://ipastrong.pages.dev/genPlist?' + new URLSearchParams(q)) });

test('valid request returns XML manifest with exact local URL', async () => {
  const r = await onRequestGet(req({ bundleid: 'com.example.testapp', name: 'Example App', version: '1.0', fetchurl: LOCAL }));
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /text\/xml/);
  const body = await r.text();
  assert.ok(body.includes(`<string>${LOCAL}</string>`));
  assert.ok(body.includes('<string>com.example.testapp</string>'));
  assert.ok(body.includes('<string>software-package</string>'));
});

test('names with Arabic, ampersand, plus and quotes are escaped', async () => {
  const r = await onRequestGet(req({ bundleid: 'com.a.b', name: 'سينمانا & Co + "x" <y>', version: '5.0+1', fetchurl: LOCAL }));
  const body = await r.text();
  assert.ok(body.includes('<string>سينمانا &amp; Co + &quot;x&quot; &lt;y&gt;</string>'));
  assert.ok(body.includes('<string>5.0+1</string>'));
});

test('rejects any non-loopback or non-8080 fetchurl', async () => {
  for (const u of [
    'https://evil.example/app.ipa',
    'http://127.0.0.1:8081/9D84DCE2-673B-4945-A8B7-DCE9C0FF644D.ipa',
    'http://192.168.1.2:8080/9D84DCE2-673B-4945-A8B7-DCE9C0FF644D.ipa',
    'http://127.0.0.1:8080/../etc/passwd',
    'http://127.0.0.1:8080/x.ipa',
  ]) {
    const r = await onRequestGet(req({ bundleid: 'com.a.b', name: 'A', version: '1', fetchurl: u }));
    assert.equal(r.status, 400, u);
  }
});

test('rejects bad bundle id, version and empty name', () => {
  const base = { bundleid: 'com.a.b', name: 'A', version: '1', fetchurl: LOCAL };
  assert.equal(validate(new URLSearchParams({ ...base, bundleid: 'com.a<b' })).error, 'bad_bundleid');
  assert.equal(validate(new URLSearchParams({ ...base, version: '1\u00002' })).error, 'bad_version');
  assert.equal(validate(new URLSearchParams({ ...base, name: '' })).error, 'bad_name');
});

test('manifest is well-formed plist structure', () => {
  const x = buildManifest({ bundleid: 'a.b', name: 'n', version: '1', fetchurl: LOCAL });
  assert.equal((x.match(/<dict>/g) || []).length, (x.match(/<\/dict>/g) || []).length);
  assert.ok(x.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
});
