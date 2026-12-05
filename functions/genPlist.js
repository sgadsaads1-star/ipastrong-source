/* GET /genPlist?bundleid=…&name=…&version=…&fetchurl=…
   مولّد manifest للتثبيت Semi-Local في تطبيق StrongStore.
   IPA يبقى على الآيفون: الرابط لازم يكون http://127.0.0.1:8080/<UUID>.ipa بالضبط،
   فهذا مو مولّد مفتوح لأي رابط على الإنترنت. ما ينخزن أي شي. */

const LOCAL_IPA = /^http:\/\/127\.0\.0\.1:8080\/[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}\.ipa$/;
const BUNDLE_ID = /^[A-Za-z0-9][A-Za-z0-9.\-]{0,199}$/;
const VERSION = /^[^\u0000-\u001F]{1,64}$/;

const xml = s => String(s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&apos;')
  // محارف تحكم غير مسموحة بـ XML 1.0
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '');

const bad = reason => new Response(JSON.stringify({ ok: false, reason }), {
  status: 400,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});

export function buildManifest({ bundleid, name, version, fetchurl }) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>items</key>
  <array>
    <dict>
      <key>assets</key>
      <array>
        <dict>
          <key>kind</key>
          <string>software-package</string>
          <key>url</key>
          <string>${xml(fetchurl)}</string>
        </dict>
      </array>
      <key>metadata</key>
      <dict>
        <key>bundle-identifier</key>
        <string>${xml(bundleid)}</string>
        <key>bundle-version</key>
        <string>${xml(version)}</string>
        <key>kind</key>
        <string>software</string>
        <key>title</key>
        <string>${xml(name)}</string>
      </dict>
    </dict>
  </array>
</dict>
</plist>
`;
}

export function validate(params) {
  const bundleid = params.get('bundleid') || '';
  const name = (params.get('name') || '').trim();
  const version = (params.get('version') || '').trim();
  const fetchurl = params.get('fetchurl') || '';
  if (!LOCAL_IPA.test(fetchurl)) return { error: 'fetchurl_must_be_local' };
  if (!BUNDLE_ID.test(bundleid)) return { error: 'bad_bundleid' };
  if (!VERSION.test(version)) return { error: 'bad_version' };
  if (!name || name.length > 200) return { error: 'bad_name' };
  return { bundleid, name, version, fetchurl };
}

export async function onRequestGet({ request }) {
  const v = validate(new URL(request.url).searchParams);
  if (v.error) return bad(v.error);
  return new Response(buildManifest(v), {
    headers: {
      'content-type': 'text/xml; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}
