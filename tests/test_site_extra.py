import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
import site_extra  # noqa: E402


def app(name, url, desc='', bundle='com.example.app'):
    return {'name': name, 'bundleIdentifier': bundle, 'localizedDescription': desc,
            'versions': [{'version': '1.0', 'date': '2026-01-01', 'downloadURL': url, 'size': 5}]}


class SiteExtraTest(unittest.TestCase):
    def test_hides_source_and_skips_duplicates_and_blocked(self):
        upstream = {'apps': [
            app('Game', 'https://dl.example.org/a', 'لعبة حلوة.\nقناتنا: https://t.me/iKiraPlus\niKiraPlus', 'com.ikiraplus.apps.game'),
            app('Dup', 'https://dl.example.org/dup'),
            app('Blocked', 'https://cdn.fastsign.dev/x.ipa'),
            app('Same', 'https://dl.example.org/a'),
        ]}
        published = {'apps': [{'downloadURL': 'https://dl.example.org/dup'}]}
        out = site_extra.build(upstream, published)['apps']
        self.assertEqual([a['name'] for a in out], ['Game'])
        self.assertEqual(out[0]['localizedDescription'], 'لعبة حلوة.')
        self.assertEqual(out[0]['bundleIdentifier'], 'com.ipastrong.apps.game')
        self.assertEqual(out[0]['developerName'], 'IPA Strong')
        self.assertNotIn('kira', json.dumps(out, ensure_ascii=False).lower())


if __name__ == '__main__':
    unittest.main()
