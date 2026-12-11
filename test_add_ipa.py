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

    def test_add_reads_ipa_and_uses_app_store_pictures(self):
        result = self.run_tool(url='https://example.org/new.ipa')
        added = result['apps'][0]
        self.assertEqual(added['bundleIdentifier'], 'com.new')
        self.assertEqual(added['name'], 'New')
        self.assertEqual(added['iconURL'], STORE['artworkUrl512'])
        self.assertEqual(added['screenshotURLs'], STORE['screenshotUrls'])
        self.assertEqual(added['localizedDescription'], 'Store description')
        self.assertEqual(added['category'], 'games')
        self.assertTrue(any('bundleId=com.new' in c for c in self.calls))
        self.assertEqual(len(result['apps']), 3)
        source_guard.validate(result)

    def test_name_and_description_win(self):
        added = self.run_tool(url='https://example.org/new.ipa', name='اسمي', description='سطر\\nسطر ثاني')['apps'][0]
        self.assertEqual(added['name'], 'اسمي')
        self.assertEqual(added['localizedDescription'], 'سطر\nسطر ثاني')
        self.assertEqual(added['screenshotURLs'], STORE['screenshotUrls'])

    def test_pasted_github_page_is_dropped_from_description(self):
        junk = 'وصف اللعبة. description Cancel Run workflow Skip to content  sgadsaads1-star ipastrong-source Actions'
        self.assertEqual(add_ipa.clean_description(junk), 'وصف اللعبة.')
        self.assertEqual(add_ipa.clean_description('وصف عادي'), 'وصف عادي')
        added = self.run_tool(url='https://example.org/new.ipa', description=junk)['apps'][0]
        self.assertEqual(added['localizedDescription'], 'وصف اللعبة.')

    def test_link_pasted_twice_or_with_spaces(self):
        url = 'https://example.org/new.ipa'
        self.assertEqual(add_ipa.clean_url(url + url), url)
        self.assertEqual(add_ipa.clean_url('  "' + url + '" '), url)
        self.assertEqual(add_ipa.clean_url('حمل من ' + url + ' هنا'), url)
        self.assertEqual(add_ipa.clean_url('http://example.org/new.ipa'), url)
        self.assertEqual(self.run_tool(url=url + url)['apps'][0]['downloadURL'], url)

    def test_not_on_app_store_stays_empty(self):
        added = self.run_tool(store=None, url='https://example.org/new.ipa', description='وصفي')['apps'][0]
        self.assertNotIn('screenshotURLs', added)
        self.assertEqual(added['localizedDescription'], 'وصفي')

    def test_wrong_app_from_name_search_is_ignored(self):
        other = dict(STORE, bundleId='com.other', trackName='Hitman: Blood Money')
        added = self.run_tool(store=other, url='https://example.org/new.ipa', name='hitman')['apps'][0]
        self.assertNotIn('screenshotURLs', added)
        self.assertEqual(added['name'], 'hitman')

    def test_name_search_accepts_real_match(self):
        same = dict(STORE, bundleId='com.other', trackName='HITMAN: Absolution')
        def opener(request, timeout=None):
            url = request.full_url
            self.calls.append(url)
            if 'lookup' in url:
                return Response(b'{"results": []}')
            if 'search' in url:
                return Response(json.dumps({'results': [same]}).encode())
            return Response(ipa())
        with patch.dict(os.environ, {'ADD_URL': 'https://example.org/new.ipa', 'ADD_NAME': 'Hitman Absolution'}), \
             patch.object(add_ipa, '__file__', str(self.root / 'add_ipa.py')), \
             patch('urllib.request.urlopen', side_effect=opener):
            add_ipa.main()
        added = json.loads((self.root / 'ipastrong.json').read_text())['apps'][0]
        self.assertEqual(added['screenshotURLs'], STORE['screenshotUrls'])

    def test_app_store_down_does_not_block(self):
        def opener(request, timeout=None):
            if request.full_url.startswith('https://itunes.apple.com/'):
                raise OSError('offline')
            return Response(ipa())
        with patch.dict(os.environ, {'ADD_URL': 'https://example.org/new.ipa'}), \
             patch.object(add_ipa, '__file__', str(self.root / 'add_ipa.py')), \
             patch('urllib.request.urlopen', side_effect=opener):
            add_ipa.main()
        self.assertEqual(len(json.loads((self.root / 'ipastrong.json').read_text())['apps']), 3)

    def test_survives_upstream_refresh(self):
        self.run_tool(url='https://example.org/new.ipa')
        upstream = json.loads(json.dumps(self.source))
        owner.apply_file(upstream, self.root)
        self.assertEqual(upstream['apps'][0]['screenshotURLs'], STORE['screenshotUrls'])
        self.assertEqual(len(upstream['apps']), 3)

    def test_existing_link_is_updated_not_duplicated(self):
        result = self.run_tool(url='https://example.org/a.ipa', name='اسم جديد')
        self.assertEqual(len(result['apps']), 2)
        self.assertEqual(result['apps'][0]['name'], 'اسم جديد')
        self.run_tool(store=None, url='https://example.org/b.ipa')  # nothing new: no error

    def test_bad_link_writes_nothing(self):
        before = (self.root / 'ipastrong.json').read_bytes()
        for url in ('', 'not a link'):
            with self.subTest(url=url), self.assertRaises(SystemExit):
                self.run_tool(url=url)
            self.assertEqual((self.root / 'ipastrong.json').read_bytes(), before)


if __name__ == '__main__':
    unittest.main()
