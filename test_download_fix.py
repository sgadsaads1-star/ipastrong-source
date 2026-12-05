import hashlib, unittest
from pipeline.download_fix import fix_sizes, encode_urls, encode_url

uid = lambda u: hashlib.sha256(u.encode()).hexdigest()


class DownloadFixTest(unittest.TestCase):
    def state(self, url, **h):
        return {'links': {uid(url): dict({'url': url}, **h)}}

    def app(self, url, size, sha=None):
        v = {'version': '1', 'downloadURL': url, 'size': size}
        a = dict(v, name='A', versions=[v])
        if sha:
            a['sha256'] = v['sha256'] = sha
        return a

    def test_size_fixed_and_stale_hash_dropped(self):
        u = 'https://github.com/o/r/releases/download/t/a.ipa'
        s = {'apps': [self.app(u, 100, 'ab' * 32)]}
        r = fix_sizes(s, self.state(u, status='ok', size=250))
        a = s['apps'][0]
        self.assertEqual((a['size'], a['versions'][0]['size']), (250, 250))
        self.assertNotIn('sha256', a); self.assertNotIn('sha256', a['versions'][0])
        self.assertEqual(r, {'sizeFixed': 2, 'staleShaRemoved': 2})

    def test_matching_size_keeps_hash(self):
        u = 'https://x.com/a.ipa'
        s = {'apps': [self.app(u, 250, 'ab' * 32)]}
        fix_sizes(s, self.state(u, status='ok', size=250))
        self.assertEqual(s['apps'][0]['sha256'], 'ab' * 32)

    def test_untrusted_observations_ignored(self):
        u = 'https://x.com/a.ipa'
        for h in ({'status': 'temporary', 'size': 9}, {'status': 'not_ipa', 'size': 9}, {'status': 'ok', 'size': None}, {'status': 'ok', 'size': 0}):
            s = {'apps': [self.app(u, 100, 'ab' * 32)]}
            fix_sizes(s, self.state(u, **h))
            self.assertEqual((s['apps'][0]['size'], s['apps'][0]['sha256']), (100, 'ab' * 32))

    def test_injected_untouched(self):
        u = 'https://x.com/a.ipa'
        s = {'apps': [self.app(u, 100, 'ab' * 32)]}
        fix_sizes(s, self.state(u, status='ok', size=5), injected_urls=[u])
        self.assertEqual(s['apps'][0]['size'], 100)

    def test_no_state(self):
        s = {'apps': [self.app('https://x.com/a.ipa', 1)]}
        self.assertEqual(fix_sizes(s, None), {'sizeFixed': 0, 'staleShaRemoved': 0})

    def test_encode(self):
        self.assertEqual(encode_url('https://ipa.cypwn.xyz/ipas/Power Warriors 18.0.ipa'), 'https://ipa.cypwn.xyz/ipas/Power%20Warriors%2018.0.ipa')
        self.assertEqual(encode_url('https://d.dev/dl/shashety-شاشتي-7'), 'https://d.dev/dl/shashety-%D8%B4%D8%A7%D8%B4%D8%AA%D9%8A-7')
        for ok in ('https://a.com/x%20y.ipa?dl=1', 'https://proxy-files.thuthuatjb.com/apps?=a/b%40c.ipa', 'https://a.com/a.ipa'):
            self.assertEqual(encode_url(ok), ok)
        s = {'apps': [self.app('https://a.com/a b.ipa', 1)]}
        self.assertEqual(encode_urls(s), {'urlsEncoded': 2})
        self.assertEqual(s['apps'][0]['versions'][0]['downloadURL'], 'https://a.com/a%20b.ipa')


if __name__ == '__main__':
    unittest.main()
