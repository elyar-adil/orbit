#!/usr/bin/env python3
"""Build dependency-free Pages; choose only complete public preview releases."""
import argparse
import html
import json
from pathlib import Path
import re
import shutil
import struct
from string import Template

ROOT = Path(__file__).resolve().parent
REPOSITORY = 'https://github.com/elyar-adil/uwa'
TAG = re.compile(r'v(\d+\.\d+\.\d+)-preview\.(\d+)\Z')
FALLBACK = 'v2.0.13-preview.14'  # verified public release; never an unpublished version marker


def links(tag):
    match = TAG.fullmatch(tag)
    if not match:
        raise ValueError('not a Uwa preview tag')
    version = match[1]
    assets = {
        'mac_url': 'Uwa-tauri-mac-arm64.zip',
        'win_url': f'Uwa_{version}_x64-setup.exe',
        'linux_url': f'Uwa_{version}_amd64.deb',
        'checksum_url': 'SHA256SUMS.txt',
    }
    return {'release_tag': tag, 'release_url': f'{REPOSITORY}/releases/tag/{tag}',
            **{key: f'{REPOSITORY}/releases/download/{tag}/{name}' for key, name in assets.items()}}


def select_release(releases):
    """Ignore drafts, non-preview tags, incomplete packages and untrusted URLs."""
    candidates = []
    if not isinstance(releases, list):
        return links(FALLBACK)
    for release in releases:
        if not isinstance(release, dict) or release.get('draft') is not False or release.get('prerelease') is not True:
            continue
        tag = release.get('tag_name')
        if not isinstance(tag, str) or not TAG.fullmatch(tag):
            continue
        desired = links(tag)
        entries = release.get('assets')
        if not isinstance(entries, list):
            continue
        uploaded = {a.get('browser_download_url') for a in entries if isinstance(a, dict)
                    and a.get('state') == 'uploaded' and isinstance(a.get('browser_download_url'), str)
                    and isinstance(a.get('size'), int) and a['size'] > 0}
        if not all(desired[k] in uploaded for k in ('mac_url', 'win_url', 'linux_url', 'checksum_url')):
            continue
        match = TAG.fullmatch(tag)
        candidates.append((tuple(int(x) for x in match[1].split('.')) + (int(match[2]),), desired))
    return max(candidates, key=lambda x: x[0])[1] if candidates else links(FALLBACK)


def build(output, release_data=None):
    selected = select_release(release_data)
    texts = json.loads((ROOT / 'copy.json').read_text(encoding='utf-8'))
    template = Template((ROOT / 'index.template.html').read_text(encoding='utf-8'))
    png = (ROOT / 'workspace.png').read_bytes()
    if png[:8] != b'\x89PNG\r\n\x1a\n' or png[12:16] != b'IHDR':
        raise ValueError('workspace capture is not a PNG')
    width, height = struct.unpack('>II', png[16:24])
    if not width or not height:
        raise ValueError('invalid workspace capture dimensions')
    output.mkdir(parents=True, exist_ok=True)
    for locale, folder, prefix in [('en', output, './'), ('zh-CN', output / 'zh', '../')]:
        folder.mkdir(parents=True, exist_ok=True)
        variables = {**texts[locale], **selected, 'lang': locale, 'prefix': prefix,
                     'image_width': str(width), 'image_height': str(height)}
        escaped = {key: html.escape(value, quote=True) for key, value in variables.items()}
        (folder / 'index.html').write_text(template.substitute(escaped), encoding='utf-8')
    for asset in ('styles.css', 'site.js', 'workspace.png'):
        shutil.copyfile(ROOT / asset, output / asset)
    shutil.copyfile(ROOT.parent / 'app-icon.svg', output / 'app-icon.svg')
    (output / '.nojekyll').touch()
    print(f'Built Uwa Pages with {selected["release_tag"]}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--release-json', type=Path)
    args = parser.parse_args()
    release_data = None
    if args.release_json:
        try:
            release_data = json.loads(args.release_json.read_text(encoding='utf-8'))
        except (OSError, ValueError):
            print('Release metadata unavailable; using verified fallback preview.')
    build(args.output, release_data)
