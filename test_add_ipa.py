import io
import json
import os
from pathlib import Path
import plistlib
import tempfile
import unittest
from unittest.mock import patch
import zipfile

import add_ipa
import catalog_owner as owner
import source_guard
from test_manage_catalog import app

STORE = {'kind': 'software', 'bundleId': 'com.new', 'trackName': 'New App', 'trackViewUrl': 'https://apps.apple.com/sa/app/new/id123?uo=4',
         'artworkUrl512': 'https://is1-ssl.mzstatic.com/image/thumb/a/512x512bb.jpg',
         'screenshotUrls': ['https://is1-ssl.mzstatic.com/s1.jpg', 'https://is1-ssl.mzstatic.com/s2.jpg'],
         'description': 'Store description', 'primaryGenreName': 'Games'}


class Response(io.BytesIO):
    def __init__(self, body, url='https://example.org/direct'):
        super().__init__(body)
        self.headers = {'Content-Length': str(len(body))}
        self._url = url
    def geturl(self): return self._url
    def __enter__(self): return self
    def __exit__(self, *args): self.close()


def ipa(bundle='com.new'):
    body = io.BytesIO()
    with zipfile.ZipFile(body, 'w') as archive:
        archive.writestr('Payload/New.app/Info.plist', plistlib.dumps({
            'CFBundleIdentifier': bundle, 'CFBundleShortVersionString': '2', 'CFBundleDisplayName': 'New'}))
    return body.getvalue()


class AddIpaTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        self.source = {'name': 'IPA Strong', 'apps': [app(), app('Other', 'https://example.org/b.ipa')]}
        (self.root / 'ipastrong.json').write_text(json.dumps(self.source))
        self.calls = []

    def fake_urlopen(self, store=STORE):
        def opener(request, timeout=None):
            url = request.full_url if hasattr(request, 'full_url') else request
            self.calls.append(url)
            if url.startswith('https://itunes.apple.com/'):
                return Response(json.dumps({'results': [store] if store else []}).encode())
            return Response(ipa())
        return opener

    def run_tool(self, store=STORE, **inputs):
        env = {'ADD_' + k.upper(): v for k, v in inputs.items()}
        with patch.dict(os.environ, env, clear=False), \
             patch.object(add_ipa, '__file__', str(self.root / 'add_ipa.py')), \
             patch('urllib.request.urlopen', side_effect=self.fake_urlopen(store)):
            add_ipa.main()
        return json.loads((self.root / 'ipastrong.json').read_text())

    def tearDown(self):
        for k in list(os.environ):
            if k.startswith('ADD_'):
                del os.environ[k]

    def test_add_uses_app_store_pictures_and_bundle_lookup(self):
        result = self.run_tool(url='https://example.org/new.ipa')
        added = result['apps'][0]
        self.assertEqual(added['bundleIdentifier'], 'com.new')
        self.assertEqual(added['iconURL'], STORE['artworkUrl512'])
        self.assertEqual(added['screenshotURLs'], STORE['screenshotUrls'])
        self.assertEqual(added['screenshots'], STORE['screenshotUrls'])
        self.assertEqual(added['category'], 'games')
        self.assertTrue(any('bundleId=com.new' in c for c in self.calls))
        self.assertEqual(len(result['apps']), 3)
        source_guard.validate(result)

    def test_owner_inputs_win_over_app_store(self):
        added = self.run_tool(url='https://example.org/new.ipa', name='اسمي', description='سطر\\nسطر ثاني',
                              icon='https://example.org/i.png', screenshots='https://example.org/1.png, https://example.org/2.png',
                              category='utilities', featured='true', extra='subtitle=وصف قصير ; tint=#1e88e5',
                              appstore='https://apps.apple.com/us/app/x/id999')['apps'][0]
        self.assertEqual(added['name'], 'اسمي')
        self.assertEqual(added['localizedDescription'], 'سطر\nسطر ثاني')
        self.assertEqual(added['iconURL'], 'https://example.org/i.png')
        self.assertEqual(added['screenshotURLs'], ['https://example.org/1.png', 'https://example.org/2.png'])
        self.assertEqual(added['category'], 'utilities')
        self.assertIs(added['_featured'], True)
        self.assertEqual(added['subtitle'], 'وصف قصير')
        self.assertEqual(added['tintColor'], '1E88E5')
        self.assertTrue(any('id=999' in c and 'country=us' in c for c in self.calls))

    def test_survives_upstream_refresh(self):
        self.run_tool(url='https://example.org/new.ipa')
        upstream = json.loads(json.dumps(self.source))
        owner.apply_file(upstream, self.root)
        self.assertEqual(upstream['apps'][0]['screenshotURLs'], STORE['screenshotUrls'])
        self.assertEqual(len(upstream['apps']), 3)

    def test_existing_link_is_updated_not_duplicated(self):
        result = self.run_tool(url='https://example.org/a.ipa', screenshots='https://example.org/s.png')
        self.assertEqual(len(result['apps']), 2)
        edited = result['apps'][0]
        self.assertEqual(edited['downloadURL'], 'https://example.org/a.ipa')
        self.assertEqual(edited['screenshotURLs'], ['https://example.org/s.png'])
        # Existing icon/description are kept; App Store only fills what was missing.
        self.assertEqual(edited['iconURL'], 'https://example.org/old.png')
        self.assertEqual(edited['localizedDescription'], 'Old')

    def test_replace_old_link_keeps_one_entry(self):
        def opener(request, timeout=None):
            url = getattr(request, 'full_url', request)
            if url.startswith('https://itunes.apple.com/'):
                return Response(json.dumps({'results': []}).encode())
            return Response(ipa('com.test'))
        with patch.dict(os.environ, {'ADD_URL': 'https://example.org/new-a.ipa', 'ADD_DESCRIPTION': 'جديد',
                                     'ADD_EXTRA': 'replace=https://example.org/a.ipa'}), \
             patch.object(add_ipa, '__file__', str(self.root / 'add_ipa.py')), \
             patch('urllib.request.urlopen', side_effect=opener):
            add_ipa.main()
        result = json.loads((self.root / 'ipastrong.json').read_text())
        self.assertEqual(len(result['apps']), 2)
        self.assertEqual(result['apps'][0]['downloadURL'], 'https://example.org/new-a.ipa')
        self.assertEqual(result['apps'][0]['localizedDescription'], 'جديد')
        self.assertFalse(any(a['downloadURL'] == 'https://example.org/a.ipa' for a in result['apps']))
        # A refresh that brings the old link back does not duplicate it.
        upstream = json.loads(json.dumps(self.source))
        owner.apply_file(upstream, self.root)
        self.assertEqual([a['downloadURL'] for a in upstream['apps']].count('https://example.org/a.ipa'), 0)

    def test_replace_with_other_bundle_carries_presentation(self):
        before_apps = len(self.source['apps'])
        with patch.dict(os.environ, {'ADD_URL': 'https://example.org/v10.ipa', 'ADD_APPSTORE': 'لا',
                                     'ADD_EXTRA': 'replace=https://example.org/a.ipa'}), \
             patch.object(add_ipa, '__file__', str(self.root / 'add_ipa.py')), \
             patch('urllib.request.urlopen', side_effect=lambda r, timeout=None: Response(ipa('com.changed'))):
            add_ipa.main()
        result = json.loads((self.root / 'ipastrong.json').read_text())
        self.assertEqual(len(result['apps']), before_apps)
        new = result['apps'][0]
        self.assertEqual((new['downloadURL'], new['bundleIdentifier']), ('https://example.org/v10.ipa', 'com.changed'))
        self.assertEqual((new['name'], new['iconURL'], new['localizedDescription']), ('Test', 'https://example.org/old.png', 'Old'))
        self.assertFalse(any(a['downloadURL'] == 'https://example.org/a.ipa' for a in result['apps']))
        upstream = json.loads(json.dumps(self.source))
        owner.apply_file(upstream, self.root)
        self.assertFalse(any(a['downloadURL'] == 'https://example.org/a.ipa' for a in upstream['apps']))

    def test_app_store_off_and_not_found(self):
        added = self.run_tool(store=None, url='https://example.org/new.ipa', appstore='لا')['apps'][0]
        self.assertFalse(any('itunes' in c for c in self.calls))
        self.assertNotIn('screenshotURLs', added)

    def test_app_store_failure_does_not_block(self):
        def opener(request, timeout=None):
            url = request.full_url if hasattr(request, 'full_url') else request
            if url.startswith('https://itunes.apple.com/'):
                raise OSError('offline')
            return Response(ipa())
        with patch.dict(os.environ, {'ADD_URL': 'https://example.org/new.ipa'}), \
             patch.object(add_ipa, '__file__', str(self.root / 'add_ipa.py')), \
             patch('urllib.request.urlopen', side_effect=opener):
            add_ipa.main()
        self.assertEqual(len(json.loads((self.root / 'ipastrong.json').read_text())['apps']), 3)

    def test_bad_inputs_write_nothing(self):
        before = (self.root / 'ipastrong.json').read_bytes()
        for inputs in ({'url': ''}, {'url': 'http://example.org/a.ipa'},
                       {'url': 'https://example.org/n.ipa', 'screenshots': 'ftp://x'},
                       {'url': 'https://example.org/n.ipa', 'appstore': 'https://evil.example/id1'},
                       {'url': 'https://example.org/n.ipa', 'extra': 'tint=blue'}, {'url': 'https://example.org/n.ipa', 'extra': '=x'}):
            with self.subTest(inputs=inputs), self.assertRaises(SystemExit):
                self.run_tool(**inputs)
            self.assertEqual((self.root / 'ipastrong.json').read_bytes(), before)
            self.assertFalse((self.root / 'catalog-owner.json').exists())

    def test_dry_run_writes_nothing(self):
        before = (self.root / 'ipastrong.json').read_bytes()
        self.run_tool(url='https://example.org/new.ipa', dry_run='true')
        self.assertEqual((self.root / 'ipastrong.json').read_bytes(), before)

    def test_wrong_ipa_for_app_store_app_is_refused(self):
        before = (self.root / 'ipastrong.json').read_bytes()
        other = dict(STORE, bundleId='com.levelinfinite.deltaforce', trackName='Delta Force')
        with self.assertRaises(SystemExit) as caught:
            self.run_tool(store=other, url='https://example.org/n.ipa', appstore='6451399876')
        self.assertIn('Delta Force', str(caught.exception))
        self.assertEqual((self.root / 'ipastrong.json').read_bytes(), before)
        # "!" uses the App Store pictures anyway (another edition of the same game).
        forced = self.run_tool(store=other, url='https://example.org/n2.ipa', appstore='6451399876!')['apps'][0]
        self.assertEqual(forced['iconURL'], STORE['artworkUrl512'])
        # With the App Store turned off the owner can still add it on purpose.
        self.assertEqual(len(self.run_tool(store=other, url='https://example.org/n.ipa', appstore='لا')['apps']), 4)

    def test_plain_extra_text_is_subtitle(self):
        added = self.run_tool(url='https://example.org/new.ipa', extra='نسخه مهكره لا تلعب على حسابك الاساسي')['apps'][0]
        self.assertEqual(added['subtitle'], 'نسخه مهكره لا تلعب على حسابك الاساسي')

    def test_parse_appstore(self):
        self.assertEqual(add_ipa.parse_appstore('https://apps.apple.com/sa/app/whatsapp/id310633997'), ('id', '310633997', 'sa'))
        self.assertEqual(add_ipa.parse_appstore('310633997'), ('id', '310633997', None))
        self.assertEqual(add_ipa.parse_appstore('WhatsApp')[0], 'search')
        self.assertEqual(add_ipa.parse_appstore('')[0], 'auto')


if __name__ == '__main__':
    unittest.main()
