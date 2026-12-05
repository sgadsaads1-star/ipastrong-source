import copy
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import source_guard as g
from blocked_apps import is_blocked
from pipeline.branding import BRAND, brand_source, clean_developer, clean_name, foreign_mentions
from pipeline.client_check import check
from pipeline.arabic import arabize_source, auto_translate, translate_feature
from pipeline.mirrors import remove_mirrors


def app(name='Game', dev='Unknown', desc='', url='https://example.org/a.ipa', bundle='com.example.game'):
    return {'name': name, 'bundleIdentifier': bundle, 'developerName': dev, 'version': '1.0',
            'versionDate': '2026-01-01', 'downloadURL': url, 'size': 10, 'iconURL': 'https://example.org/i.png',
            'localizedDescription': desc,
            'versions': [{'version': '1.0', 'date': '2026-01-01', 'downloadURL': url, 'size': 10}]}


def source(*apps):
    return {'name': 'ipastrong', 'identifier': 'com.ipastrong.store',
            'sourceURL': 'https://ipastrong.pages.dev/ipastrong.json',
            'apps': list(apps)}


class BrandingTest(unittest.TestCase):
    def test_other_store_credits_removed(self):
        s = source(
            app('Niyaz', 'ipaomtk.com', 'Niyaz. Listed by IPAOMTK.\nOriginal app page: https://ipaomtk.com/niyaz/\n\nUpstream variant: emulator'),
            app('Car', 'Karbin-Store', 'Car for iOS. Listed by iOSvizor.\nOriginal app page: https://iosvizor.com/games/car/'),
            app('News', 'TTJB IPA Repo', 'Chức năng đã thêm: Premium - IPA đã được kiểm tra và tổng hợp bởi TTJB Team'),
            app('Feather', 'IPA', 'Latest version of Feather. Join my telegram: t.me/riftysIPAlibrary'),
        )
        brand_source(s)
        a = s['apps']
        self.assertEqual(a[0]['localizedDescription'], 'Niyaz.\n\nUpstream variant: emulator')
        self.assertEqual(a[1]['localizedDescription'], 'Car for iOS.')
        self.assertEqual(a[2]['localizedDescription'], 'الميزة المضافة: Premium')
        self.assertEqual(a[3]['localizedDescription'], 'Latest version of Feather.')
        self.assertTrue(all(x['developerName'] == BRAND for x in a))
        self.assertEqual(foreign_mentions(s), [])

    def test_real_developers_and_tweak_names_kept(self):
        self.assertEqual(clean_developer('Spotify'), 'Spotify')
        self.assertEqual(clean_developer('SayGames LTD'), 'SayGames LTD')
        self.assertEqual(clean_developer('dvntms & IPA Vault'), BRAND)
        self.assertEqual(clean_name('Telegram (TGExtra)'), 'Telegram (TGExtra)')
        self.assertEqual(clean_name('YouMod (2.0.0) + Bonus Tweaks (IPAVault) iOS 16+'), 'YouMod (2.0.0) + Bonus Tweaks iOS 16+')

    def test_untouched_when_nothing_foreign_and_idempotent(self):
        text = 'Line one\n\n\n\nLine two  \n'
        s = source(app(dev='Rollic Games', desc=text))
        brand_source(s)
        self.assertEqual(s['apps'][0]['localizedDescription'], text)
        once = copy.deepcopy(source(app(desc='x. Listed by IPAOMTK.')))
        brand_source(once)
        twice = copy.deepcopy(once)
        brand_source(twice)
        self.assertEqual(once, twice)

    def test_inline_telegram_links_and_cypwn_tag_removed(self):
        s = source(app('Spotify++8.6.94_CyPwn', 'Spotify', 'Spotify++ 8.6.94 | CyPwn edition.'),
                   app('Wayfurther', 'Shibo Lyu', 'Mod features: - Dark Mode Telegram Channel: https://t.me/s/wayfurtherapp '
                       'Telegram Group: https://t.me/s/wayfurther Note: not a Niantic product.'))
        brand_source(s)
        a = s['apps']
        self.assertEqual(a[0]['name'], 'Spotify++8.6.94')
        self.assertEqual(a[0]['localizedDescription'], 'Spotify++ 8.6.94')
        self.assertEqual(a[1]['localizedDescription'], 'Mod features: - Dark Mode Note: not a Niantic product.')
        self.assertEqual(a[1]['developerName'], 'Shibo Lyu')
        self.assertEqual(clean_name('CyPwn Toolbox'), 'CyPwn Toolbox')

    def test_mod_forum_credits_removed(self):
        s = source(app('MyFitnessPal_TS', 'MyFitnessPal', 'v22.20.0 Premium Unlocked by Platinmods.'),
                   app('HelloWeatherVIP', 'Hello Weather', 'HelloWeather VIP Lifetime by Sultan.'))
        brand_source(s)
        self.assertEqual(s['apps'][0]['localizedDescription'], 'v22.20.0 Premium Unlocked.')
        self.assertEqual(s['apps'][1]['localizedDescription'], 'HelloWeather VIP Lifetime.')

    def test_new_branding_rule_on_arabized_app_not_wrapped_twice(self):
        a = app('Wayfurther', 'Shibo Lyu', 'Wayfurther is a mod.\nTelegram Channel: https://t.me/s/wayfurtherapp\nNote: unofficial.')
        s = source(a)
        arabize_source(s, '.')
        built = s['apps'][0]['localizedDescription']
        self.assertEqual(built.count('📝'), 1)
        brand_source(s)  # rule added after the app was already arabized
        arabize_source(s, '.')
        self.assertEqual(s['apps'][0]['localizedDescription'].count('📝'), 1)
        self.assertNotIn('t.me', s['apps'][0]['localizedDescription'])
        self.assertNotIn('📝', s['apps'][0]['_originalDescription'])

    def test_own_channel_kept(self):
        s = source(app(desc='Join https://t.me/ipastrong for more.'))
        brand_source(s)
        self.assertEqual(s['apps'][0]['localizedDescription'], 'Join https://t.me/ipastrong for more.')

    def test_promo_only_description_gets_store_line(self):
        s = source(app('Clip', desc='Join https://t.me/+abc for more.'))
        brand_source(s)
        self.assertEqual(s['apps'][0]['localizedDescription'], 'Clip — متوفر على IPA Strong')


class ArabicTest(unittest.TestCase):
    def test_features_translated_and_layout(self):
        a = app('Knight Survivors', desc='Knight Survivors.\n\nUpstream variant: Unlimited Coins, No Ads, Damage Multiplier')
        a['minOSVersion'] = '15.0'
        a['_category'] = 'Games'
        s = source(a)
        arabize_source(s, '/nonexistent')
        self.assertEqual(s['apps'][0]['localizedDescription'],
                         'لعبة Knight Survivors — نسخة معدّلة.\n✨ المميزات: العملات غير محدودة، بدون إعلانات، مضاعفة الضرر\n📱 يتطلب iOS 15.0 أو أحدث')

    def test_idempotent_and_owner_arabic_kept(self):
        s = source(app('Spotify', desc='Injected with Premium'), app('Mine', desc='وصف المالك بالعربي'))
        arabize_source(s, '/nonexistent')
        once = copy.deepcopy(s)
        arabize_source(s, '/nonexistent')
        self.assertEqual(s, once)
        self.assertEqual(s['apps'][1]['localizedDescription'], 'وصف المالك بالعربي')
        self.assertNotIn('_originalDescription', s['apps'][1])

    def test_upstream_text_change_rebuilds(self):
        s = source(app('Spotify', desc='Injected with Premium'))
        arabize_source(s, '/nonexistent')
        s['apps'][0]['localizedDescription'] = 'Injected with No Ads'
        arabize_source(s, '/nonexistent')
        self.assertIn('بدون إعلانات', s['apps'][0]['localizedDescription'])

    def test_translation_overlay_used(self):
        with tempfile.TemporaryDirectory() as temp:
            (Path(temp) / 'translations').mkdir()
            (Path(temp) / 'translations' / 'ar.json').write_text(
                json.dumps({'com.example.game|game': 'لعبة حلوة.'}, ensure_ascii=False), encoding='utf-8')
            s = source(app('Game', desc='A very long English description about the game and its levels.'))
            arabize_source(s, temp)
            self.assertEqual(s['apps'][0]['localizedDescription'], 'لعبة حلوة.')

    def test_templates(self):
        self.assertEqual(auto_translate('This is a modded version of Spotify. This works with sidestore!!'),
                         'نسخة معدّلة من Spotify. تشتغل على SideStore.')
        self.assertIsNone(auto_translate('A beautiful app to track your habits every day.'))
        self.assertEqual(translate_feature('RyukGram'), 'RyukGram')
        self.assertEqual(auto_translate('An IPA file is the installation package format used for iOS devices, allowing users to manually install ap'), '')
        self.assertEqual(auto_translate('An IPA file is the iOS application package format used to manually install apps on iPhone and iPad devices'), '')
        self.assertIsNone(auto_translate('Full app description here. App that helps you find gas stations near you with the cheapest prices'))
        self.assertEqual(auto_translate('Full app description here. This works with sidestore!'), 'تشتغل على SideStore.')
        self.assertEqual(auto_translate('A user requested it so here it is. This app is TrollStore-only.'), 'يشتغل بس على TrollStore.')
        self.assertIn('Satella', auto_translate('Includes Satella Jailed to unlock all in-app purchases. Click the floating purple star icon to open Satella settings. Enable tweak and turn on Receipt'))
        self.assertIsNone(auto_translate('A user requested it so here it is. Another AI photo editor with many filters and effects.'))


class MirrorTest(unittest.TestCase):
    def test_proxy_copy_removed_but_mods_kept(self):
        gh = 'https://github.com/x/r/releases/download/1/TikTok_47.0_Premium.ipa'
        proxy = 'https://proxy-files.thuthuatjb.com/apps?=x/r/releases/download/1/TikTok_47.0_Premium.ipa'
        other_mod = 'https://github.com/x/r/releases/download/1/TikTok_47.0_ASJTikTok.ipa'
        s = source(app('TikTok', url=proxy, bundle='com.zhiliaoapp.musically'),
                   app('TikTok', url=gh, bundle='com.zhiliaoapp.musically'),
                   app('TikTok', url=other_mod, bundle='com.zhiliaoapp.musically'))
        for a in s['apps']:
            a['version'] = '47.0'
        self.assertEqual(remove_mirrors(s)['removedMirrors'], 1)
        self.assertEqual([a['downloadURL'] for a in s['apps']], [gh, other_mod])


class BlockingTest(unittest.TestCase):
    def test_competitor_store_apps_blocked(self):
        self.assertTrue(is_blocked(app('IPAOMTK', bundle='ipaomtk.installer')))
        self.assertTrue(is_blocked(app('CyPwn Store', bundle='Ed0ardo.CyPwnStore')))
        self.assertTrue(is_blocked(app('X', url='https://cdn.fastsign.dev/x.ipa')))
        self.assertTrue(is_blocked(app('X', url='https://appstore.sidelix.vip/repos/download/1/a.ipa')))
        self.assertTrue(is_blocked(dict(app('X'), _sourceURL='https://apps.nabzclan.vip/repos/altstore.php')))
        self.assertFalse(is_blocked(app('Scarlet', bundle='com.scarlet.app')))
        self.assertTrue(is_blocked(app('AppCake7_TS', bundle='cypwn.AppCake7_TS.7.2.2')))
        self.assertTrue(is_blocked(app('iCardVerify', bundle='com.i.card.verify.iCardVerify')))
        self.assertTrue(is_blocked(app('Cash App - AlpineV5Trial (Hacked)', bundle='com.squareup.cash')))
        self.assertFalse(is_blocked(app('Cash App', bundle='com.squareup.cash')))
        # TrollStore app stores (catalogs of other apps)
        self.assertTrue(is_blocked(app('TSStore', bundle='com.trst.storek')))
        self.assertTrue(is_blocked(app('TSstore_TS', bundle='cypwn.TSstore_TS.3.0.1')))
        self.assertTrue(is_blocked(app('TrollApps', bundle='org.resonance.store')))
        self.assertTrue(is_blocked(app('AsTools', bundle='rn.notes.best')))
        # owner-removed: Anime Cloud AS (the other Anime Cloud builds stay)
        self.assertTrue(is_blocked(app('Anime Cloud AS', bundle='com.magis.abid')))
        self.assertFalse(is_blocked(app('Anime Cloud', bundle='com.animecloud.rm')))
        self.assertFalse(is_blocked(app('TrollStore Checker', bundle='com.example.tscheck')))

    def test_official_only_tweak(self):
        import blocked_apps
        with patch.dict(blocked_apps.OFFICIAL_ONLY, {'ryukgram': 'source.ryuksign.com'}, clear=True):
            official = app('RyukGram', url='https://source.ryuksign.com/ipas/a.ipa', bundle='com.burbn.instagram')
            self.assertFalse(is_blocked(official))
            self.assertTrue(is_blocked(dict(official, _expandedSocial=True)))  # older release
            self.assertTrue(is_blocked(app('Ryukgram (Hacked)', url='https://other.example/x.ipa', bundle='com.burbn.instagram')))
            self.assertTrue(is_blocked(app('Instagram', url='https://github.com/a/b/Instagram_454.0.0_RyukGram_x.ipa', bundle='com.burbn.instagram')))
            self.assertTrue(is_blocked(app('Instagram', url='https://proxy-files.thuthuatjb.com/apps?=a/b/Instagram_454.0.0_RyukGram_x.ipa', bundle='com.burbn.instagram')))
            self.assertFalse(is_blocked(app('Instagram', url='https://github.com/a/b/Instagram_454.0.0_Premium.ipa', bundle='com.burbn.instagram')))
            self.assertFalse(is_blocked(app('RyukSign', url='https://dl.example/ryuksign-v3.0', bundle='com.ryuk.sign')))


class ClientCheckTest(unittest.TestCase):
    def test_valid_source(self):
        self.assertTrue(check(source(app(dev='IPA Strong')))['ok'])

    def test_breaking_problems_rejected(self):
        bad = app(dev='IPA Strong')
        bad['size'] = '10'
        bad['downloadURL'] = 'http://example.org/a.ipa'
        result = check(source(bad))
        self.assertFalse(result['ok'])
        self.assertEqual(result['errorCount'], 2)


class GuardTest(unittest.TestCase):
    def test_publish_brands_and_blocks_bad_output(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / 'backups').mkdir()
            (root / 'source-config.json').write_text('{"brand": "IPA Strong"}')
            old = json.dumps(source(app())).encode()
            g.publish(root, old, source(app(dev='NabzClan', desc='Game. Listed by IPAOMTK.')))
            out = json.loads((root / 'ipastrong.json').read_text())
            self.assertEqual(out['apps'][0]['developerName'], BRAND)
            self.assertEqual(json.loads((root / 'status.json').read_text())['apps'], 1)
            broken = source(app())
            broken['apps'][0]['size'] = 'big'
            (root / 'ipastrong.json').write_bytes(old)
            with self.assertRaises(ValueError):
                g.publish(root, old, broken)
            self.assertEqual((root / 'ipastrong.json').read_bytes(), old)

    def test_automatic_big_drop_blocked(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / 'source-config.json').write_text('{"publishGuard": {"maxDropPercent": 15}}')
            with self.assertRaises(ValueError):
                g.drop_guard(root, 100, {'apps': [app()] * 80})
            g.drop_guard(root, 100, {'apps': [app()] * 90})
            with patch.dict(os.environ, {'IPASTRONG_ALLOW_BIG_DROP': '1'}):
                g.drop_guard(root, 100, {'apps': [app()] * 10})


if __name__ == '__main__':
    unittest.main()


class IKiraCreditTest(unittest.TestCase):
    def test_credit_line_removed_names_kept(self):
        from pipeline import branding
        text = 'لعبة نينتندو سويتش حصرية.\n\n- قد تحتوي تحميل داخلي.\n\nتم الرفع والنشر بواسطة كيرا بلس - @iKiraPlus'
        self.assertEqual(branding.clean_text(text), 'لعبة نينتندو سويتش حصرية.\n\n- قد تحتوي تحميل داخلي.')
        self.assertEqual(branding.clean_text('تطبيق Hitv Kira.'), 'تطبيق Hitv Kira.')
