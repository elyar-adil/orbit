import base64
import json
import unittest

from build import FALLBACK
from release_sync import REPO, WORKFLOWS, should_refresh
from test_site import fixture

TAG = 'v2.0.15-preview.16'
SOURCE = 'a' * 40
RECOVERY_SOURCE = 'b' * 40


def file_content(value):
    return {'type': 'file', 'encoding': 'base64',
            'content': base64.b64encode(json.dumps(value).encode()).decode()}


class FakeAPI:
    def __init__(self, responses):
        self.responses = responses
        self.calls = []

    def __call__(self, endpoint, *, missing_ok=False):
        self.calls.append(endpoint)
        if endpoint not in self.responses:
            raise AssertionError('Unexpected API call: ' + endpoint)
        return self.responses[endpoint]


def event_release(action='published', tag=TAG):
    return {'action': action, 'repository': {'full_name': REPO},
            'release': {'id': 271, 'tag_name': tag, 'draft': False, 'prerelease': True}}


def event_workflow(name='Publish verified desktop preview', source=SOURCE):
    return {'action': 'completed', 'repository': {'full_name': REPO}, 'workflow_run': {
        'name': name, 'path': WORKFLOWS[name], 'head_sha': source,
        'repository': {'full_name': REPO}, 'head_repository': {'full_name': REPO},
        'head_branch': 'main', 'event': 'push', 'status': 'completed',
        'conclusion': 'success', 'id': 191, 'run_attempt': 2,
    }}


def workflow_api(source=SOURCE):
    return {
        f'repos/{REPO}/actions/runs/191/attempts/2/jobs?per_page=100':
            {'jobs': [{'name': 'prepare', 'status': 'completed', 'conclusion': 'success'},
                      {'name': 'publish', 'status': 'completed', 'conclusion': 'success'}]},
        f'repos/{REPO}/contents/release-preview.json?ref={source}':
            file_content({'tag': TAG, 'version': '2.0.15', 'publish_mode': 'auto'}),
        f'repos/{REPO}/releases/tags/{TAG}': fixture(TAG),
        f'repos/{REPO}/git/ref/tags/{TAG}': {'object': {'sha': source, 'type': 'commit'}},
    }


class ReleaseRefreshTest(unittest.TestCase):
    def test_public_owner_published_and_edited_preview(self):
        for action in ('published', 'edited'):
            with self.subTest(action=action):
                actual = fixture(TAG)
                actual['id'] = 271
                api = FakeAPI({f'repos/{REPO}/releases/271': actual})
                self.assertTrue(should_refresh('release', event_release(action), REPO, api))
                self.assertEqual(api.calls, [f'repos/{REPO}/releases/271'])

    def test_skip_draft_nonpreview_and_wrong_repo(self):
        for change in ({'draft': True}, {'prerelease': False}, {'tag_name': 'v2.0.15'},
                       {'id': '271'}, {'id': True}):
            event = event_release()
            event['release'].update(change)
            self.assertFalse(should_refresh('release', event, REPO, FakeAPI({})))
        self.assertFalse(should_refresh('release', event_release('deleted'), REPO, FakeAPI({})))
        self.assertFalse(should_refresh('release', event_release(), 'another/uwa', FakeAPI({})))

    def test_current_api_release_must_be_complete_and_match_event(self):
        for change in ('partial', 'draft', 'wrong_tag', 'wrong_id', 'missing', 'zero_size'):
            actual = fixture(TAG)
            actual['id'] = 271
            if change == 'partial':
                actual['assets'].pop()
            elif change == 'draft':
                actual['draft'] = True
            elif change == 'wrong_tag':
                actual = fixture(FALLBACK)
                actual['id'] = 271
            elif change == 'wrong_id':
                actual['id'] = 272
            elif change == 'missing':
                actual = None
            elif change == 'zero_size':
                actual['assets'][0]['size'] = 0
            self.assertFalse(should_refresh('release', event_release(), REPO,
                                           FakeAPI({f'repos/{REPO}/releases/271': actual})), change)

    def test_verified_auto_publish_refreshes(self):
        api = FakeAPI(workflow_api())
        self.assertTrue(should_refresh('workflow_run', event_workflow(), REPO, api))
        self.assertEqual(api.calls, list(workflow_api()))

    def test_manual_build_or_failed_publish_does_not_refresh(self):
        jobs_url = f'repos/{REPO}/actions/runs/191/attempts/2/jobs?per_page=100'
        for status in ('skipped', 'failure', 'cancelled'):
            api = FakeAPI({jobs_url: {'jobs': [{'name': 'publish', 'status': 'completed', 'conclusion': status}]}})
            self.assertFalse(should_refresh('workflow_run', event_workflow(), REPO, api))
        api = FakeAPI({jobs_url: {'jobs': [{'name': 'build', 'status': 'completed', 'conclusion': 'success'}]}})
        self.assertFalse(should_refresh('workflow_run', event_workflow(), REPO, api))
        responses = workflow_api()
        responses[f'repos/{REPO}/contents/release-preview.json?ref={SOURCE}'] = file_content({'tag': TAG, 'publish_mode': 'manual'})
        self.assertFalse(should_refresh('workflow_run', event_workflow(), REPO, FakeAPI(responses)))

    def test_untrusted_workflow_source_fails_closed(self):
        for change in ({'head_branch': 'fork'}, {'head_repository': {'full_name': 'another/uwa'}},
                       {'repository': {'full_name': 'another/uwa'}}, {'event': 'pull_request'},
                       {'head_sha': 'main'}, {'name': 'Main checks'}, {'path': '.github/workflows/ci.yml'},
                       {'conclusion': 'failure'}, {'run_attempt': 0}, {'id': '191'}):
            event = event_workflow()
            event['workflow_run'].update(change)
            self.assertFalse(should_refresh('workflow_run', event, REPO, FakeAPI({})), change)

    def test_auto_publish_must_match_current_public_tag_and_all_assets(self):
        responses = workflow_api()
        responses[f'repos/{REPO}/git/ref/tags/{TAG}']['object']['sha'] = RECOVERY_SOURCE
        self.assertFalse(should_refresh('workflow_run', event_workflow(), REPO, FakeAPI(responses)))
        responses = workflow_api()
        responses[f'repos/{REPO}/releases/tags/{TAG}']['assets'].pop()
        self.assertFalse(should_refresh('workflow_run', event_workflow(), REPO, FakeAPI(responses)))

    def test_recovery_uses_previously_verified_source_not_recovery_marker_commit(self):
        event = event_workflow('Recover verified desktop preview', RECOVERY_SOURCE)
        responses = workflow_api(SOURCE)
        responses[f'repos/{REPO}/contents/release-recovery.json?ref={RECOVERY_SOURCE}'] = file_content(
            {'run_id': 90, 'source_sha': SOURCE})
        api = FakeAPI(responses)
        self.assertTrue(should_refresh('workflow_run', event, REPO, api))
        self.assertIn(f'repos/{REPO}/contents/release-preview.json?ref={SOURCE}', api.calls)
        self.assertNotIn(f'repos/{REPO}/contents/release-preview.json?ref={RECOVERY_SOURCE}', api.calls)


if __name__ == '__main__':
    unittest.main()
