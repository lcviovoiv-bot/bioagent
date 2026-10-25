"""Validate V4.1 exact-head follow-ups, acknowledgments and exclusive writes."""
import json
from pathlib import Path
import re

root = Path(__file__).resolve().parent
cfg = json.loads((root / '65_V41八包续派配置.json').read_text(encoding='utf-8'))
registry = json.loads((root / '15_主控审查与派工.json').read_text(encoding='utf-8'))
packages = cfg['packages']
states = {x['id']: x for x in registry['v41_followup_dispatches']}
assert len(packages) == 8
assert {p['id'] for p in packages} == {f'WB{i}S' for i in range(1, 9)}
assert set(states) == {p['id'] for p in packages}
paths = []
for p in packages:
    assert re.fullmatch(r'[a-f0-9]{40}', p['resume_head'])
    assert states[p['id']]['resume_head'] == p['resume_head']
    state = states[p['id']]
    assert state['state'] in {'issued_to_repository_awaiting_ack', 'claimed', 'running', 'awaiting_review', 'blocked', 'completed'}
    if state['state'] == 'issued_to_repository_awaiting_ack':
        assert state['ack_evidence'] is None
    if state['state'] in {'claimed', 'running', 'awaiting_review', 'completed'}:
        assert state.get('ack_evidence') and state.get('worktree') and state.get('branch')
    if state['state'] == 'completed':
        assert state.get('review_evidence') and re.fullmatch(r'[a-f0-9]{40}', state.get('reviewed_head', ''))
    assert isinstance(state['remote_message_sent'], bool)
    assert (root / p['document']).is_file()
    assert set(p['final_integration_gates']) <= set(states)
    for candidate in p['exclusive_files']:
        path = candidate.rstrip('/')
        for other, owner in paths:
            assert not (path == other or path.startswith(other + '/') or other.startswith(path + '/')), (p['id'], owner, path)
        paths.append((path, p['id']))
    text = (root / p['document']).read_text(encoding='utf-8')
    assert p['resume_head'] in text
    for link in re.findall(r'\]\(([^)]+)\)', text):
        assert (root / p['document']).parent.joinpath(link).exists(), link
assert cfg['final_integrated_sha'] is None
print('V4.1 dispatch validated: 8 exact heads, disjoint writes, briefs linked, acknowledgments not fabricated')
