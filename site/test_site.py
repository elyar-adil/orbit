import tempfile
import unittest
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlsplit
from build import build, links, select_release, FALLBACK


class LinkParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.links, self.ids = [], set()

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        self.links += [attrs[k] for k in ('href', 'src') if k in attrs]
        if 'id' in attrs:
            self.ids.add(attrs['id'])


def fixture(tag):
    desired = links(tag)
    return {'draft': False, 'prerelease': True, 'tag_name': tag, 'assets': [
        {'browser_download_url': desired[k], 'size': 100, 'state': 'uploaded'}
        for k in ('mac_url', 'win_url', 'linux_url', 'checksum_url')]}


class SiteTest(unittest.TestCase):
    def test_select_complete_public_release(self):
        valid = fixture('v2.0.15-preview.16')
        incomplete = fixture('v2.0.16-preview.17')
        incomplete['assets'].pop()
        draft = fixture('v2.0.17-preview.18')
        draft['draft'] = True
        self.assertEqual(select_release([draft, incomplete, valid, fixture(FALLBACK)])['release_tag'], valid['tag_name'])

    def test_reject_wrong_asset_origin(self):
        wrong = fixture('v2.0.15-preview.16')
        wrong['assets'][0]['browser_download_url'] = wrong['assets'][0]['browser_download_url'].replace('github.com', 'example.test')
        self.assertEqual(select_release([wrong])['release_tag'], FALLBACK)

    def test_reject_unuploaded_assets(self):
        wrong = fixture('v2.0.15-preview.16')
        wrong['assets'][0]['state'] = 'new'
        self.assertEqual(select_release([wrong])['release_tag'], FALLBACK)

    def test_fallback(self):
        self.assertEqual(select_release(None)['release_tag'], FALLBACK)
        self.assertEqual(select_release({'error': 'rate limited'})['release_tag'], FALLBACK)

    def test_new_draft_or_partial_preview_preserves_previous_public_downloads(self):
        current = fixture('v2.0.14-preview.15')
        candidate = fixture('v2.0.15-preview.16')
        candidate['draft'] = True
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for incomplete in (candidate, {**candidate, 'draft': False, 'assets': candidate['assets'][:-1]}):
                build(root, [incomplete, current], require_public=True)
                for lang in ('index.html', 'zh/index.html'):
                    text = (root / lang).read_text(encoding='utf-8')
                    self.assertIn('v2.0.14-preview.15', text)
                    self.assertNotIn('v2.0.15-preview.16', text)
            candidate['draft'] = False
            build(root, [current, candidate], require_public=True)
            for lang in ('index.html', 'zh/index.html'):
                text = (root / lang).read_text(encoding='utf-8')
                self.assertIn('v2.0.15-preview.16', text)
                self.assertNotIn('v2.0.14-preview.15', text)

    def test_live_build_cannot_replace_website_on_release_api_failure(self):
        for data in (None, {'error': 'rate limited'}, [], [{'draft': True}], [fixture(FALLBACK) | {'assets': []}]):
            with self.assertRaises(ValueError):
                select_release(data, require_public=True)

    def test_both_languages_links_and_output(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            build(root, [fixture('v2.0.15-preview.16')])
            for path in (root / 'index.html', root / 'zh/index.html'):
                text = path.read_text(encoding='utf-8')
                self.assertIn('v2.0.15-preview.16', text)
                self.assertNotIn('$release_', text)
                self.assertIn('width="1672" height="941"', text)
                self.assertIn('data-demo-tabs', text)
                self.assertIn('aria-controls="panel-review"', text)
                self.assertIn('site.js', text)
                parser = LinkParser()
                parser.feed(text)
                for href in parser.links:
                    parts = urlsplit(href)
                    if parts.scheme:
                        self.assertEqual(parts.netloc, 'github.com')
                        self.assertTrue(parts.path.startswith('/elyar-adil/uwa'))
                    elif parts.path:
                        target = (path.parent / parts.path).resolve()
                        self.assertTrue(target.is_relative_to(root))
                        self.assertTrue(target.is_file() or (target / 'index.html').is_file(), href)
                    elif parts.fragment:
                        self.assertIn(parts.fragment, parser.ids)
            self.assertTrue((root / '.nojekyll').exists())
            self.assertTrue((root / 'flight.webp').exists())
            self.assertTrue((root / 'stage.webp').exists())
            self.assertTrue((root / 'orbit.js').exists())
            self.assertFalse((root / 'workspace.png').exists())
            self.assertFalse((root / 'capture-workspace.cjs').exists())


if __name__ == '__main__':
    unittest.main()
