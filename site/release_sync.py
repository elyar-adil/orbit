#!/usr/bin/env python3
"""Read-only gate for refreshing Pages after a real public Uwa preview."""
import argparse
import base64
import json
import os
from pathlib import Path
import re
import subprocess
import sys

from build import REPOSITORY, TAG, complete_preview

REPO = REPOSITORY.removeprefix('https://github.com/')
SHA = re.compile(r'[a-f0-9]{40}\Z')
WORKFLOWS = {
    'Publish verified desktop preview': '.github/workflows/auto-preview-release.yml',
    'Recover verified desktop preview': '.github/workflows/recover-preview.yml',
}


def positive_int(value):
    return type(value) is int and value > 0


def valid_sha(value):
    return isinstance(value, str) and SHA.fullmatch(value) is not None


def valid_tag(value):
    return isinstance(value, str) and TAG.fullmatch(value) is not None


def gh_api(endpoint, *, missing_ok=False):
    result = subprocess.run(['gh', 'api', endpoint], text=True, capture_output=True)
    if result.returncode:
        if missing_ok and re.search(r'\bHTTP 404\b', result.stderr):
            return None
        raise RuntimeError(f'GitHub API {endpoint}: {result.stderr.strip() or result.stdout.strip()}')
    return json.loads(result.stdout)


def marker(api, repo, filename, source):
    """Read data at an immutable commit; never run code from an upstream workflow."""
    if not valid_sha(source):
        return None
    item = api(f'repos/{repo}/contents/{filename}?ref={source}')
    if item.get('encoding') != 'base64' or item.get('type') != 'file':
        return None
    content = base64.b64decode(item['content'])
    value = json.loads(content)
    return value if isinstance(value, dict) else None


def should_refresh(event_name, event, repo, api=gh_api):
    if repo != REPO or event.get('repository', {}).get('full_name') != repo:
        return False
    if event_name == 'release':
        release = event.get('release', {})
        if (event.get('action') not in ('published', 'edited')
                or release.get('draft') is not False or release.get('prerelease') is not True
                or not positive_int(release.get('id')) or not valid_tag(release.get('tag_name'))):
            return False
        # Verify current API state rather than trusting the event's asset list.
        current = api(f'repos/{repo}/releases/{release["id"]}', missing_ok=True)
        return bool(complete_preview(current) and current.get('id') == release['id']
                    and current.get('tag_name') == release['tag_name'])
    if event_name != 'workflow_run' or event.get('action') != 'completed':
        return False

    run = event.get('workflow_run', {})
    name, path, source = run.get('name'), run.get('path'), run.get('head_sha')
    if (name not in WORKFLOWS or path != WORKFLOWS[name]
            or run.get('repository', {}).get('full_name') != repo
            or run.get('head_repository', {}).get('full_name') != repo
            or run.get('head_branch') != 'main'
            or run.get('event') not in ('push', 'workflow_dispatch')
            or run.get('status') != 'completed' or run.get('conclusion') != 'success'
            or not positive_int(run.get('id')) or not positive_int(run.get('run_attempt'))
            or not valid_sha(source)):
        return False

    # A successful manual-build workflow has a skipped publish job. It must not
    # refresh Pages. Inspect this exact attempt rather than a later rerun.
    jobs = api(f'repos/{repo}/actions/runs/{run["id"]}/attempts/{run["run_attempt"]}/jobs?per_page=100')
    publish = [job for job in jobs.get('jobs', []) if job.get('name') == 'publish']
    if len(publish) != 1 or publish[0].get('status') != 'completed' or publish[0].get('conclusion') != 'success':
        return False

    if name == 'Recover verified desktop preview':
        recovery = marker(api, repo, 'release-recovery.json', source)
        source = recovery.get('source_sha') if recovery else None
        if not valid_sha(source):
            return False
    preview = marker(api, repo, 'release-preview.json', source)
    if not preview or not valid_tag(preview.get('tag')):
        return False
    if name == 'Publish verified desktop preview' and preview.get('publish_mode') != 'auto':
        return False

    tag = preview['tag']
    # The publisher is responsible for checksums and provenance. Reconfirm
    # the exact public package/tag state before requesting a website refresh.
    release = api(f'repos/{repo}/releases/tags/{tag}', missing_ok=True)
    if not complete_preview(release) or release.get('tag_name') != tag:
        return False
    ref = api(f'repos/{repo}/git/ref/tags/{tag}', missing_ok=True)
    return bool(ref and ref.get('object', {}).get('type') == 'commit'
                and ref['object'].get('sha') == source)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--event', default=os.environ.get('GITHUB_EVENT_NAME'))
    parser.add_argument('--event-json', type=Path, default=os.environ.get('GITHUB_EVENT_PATH'))
    parser.add_argument('--repo', default=os.environ.get('GITHUB_REPOSITORY'))
    args = parser.parse_args()
    if not args.event_json:
        parser.error('event JSON is required')
    event = json.loads(args.event_json.read_text())
    refresh = should_refresh(args.event, event, args.repo)
    print('ready=' + str(refresh).lower())
    print('Public preview checked; request main Pages refresh.' if refresh
          else 'No eligible public preview publication; Pages unchanged.', file=sys.stderr)


if __name__ == '__main__':
    main()
