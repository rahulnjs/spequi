import test from 'node:test';
import assert from 'node:assert/strict';
import { requestHistory, renderRequestHistory } from '../src/history-view.mjs';

test('history lists answered and skipped agent questions after their request, and leaves open ones out', async () => {
  const change = { id: 'flow' };
  const jobs = [
    {
      id: 'j1',
      action: 'start-plan',
      change: 'flow',
      createdAt: '2026-12-20T10:00:00.000Z',
      message: 'Turn product emails off for new accounts',
      logs: [],
      questions: [
        { id: 'q1', message: 'Should existing accounts keep their setting?', options: [], askedAt: '2026-12-20T10:01:00.000Z', answer: 'Keep their current setting <b>', answeredAt: '2026-12-20T10:02:00.000Z' },
        { id: 'q2', message: 'Which template?', options: [], askedAt: '2026-12-20T10:03:00.000Z', answer: 'Skipped. Decide it yourself…', skipped: true, answeredAt: '2026-12-20T10:03:30.000Z' },
        { id: 'q3', message: 'Still open?', options: [], askedAt: '2026-12-20T10:04:00.000Z' },
      ],
    },
    { id: 'j2', action: 'revise-plan', change: 'flow', createdAt: '2026-12-20T10:10:00.000Z', message: 'Tighten specs', logs: [] },
  ];
  const entries = await requestHistory('/nowhere', change, jobs);
  assert.deepEqual(entries.map((entry) => entry.id), ['j1', 'q1', 'q2', 'j2']);
  const html = renderRequestHistory(entries, change);
  assert.match(html, /Your agent asked/);
  assert.match(html, /Should existing accounts keep their setting\?/);
  assert.match(html, /Keep their current setting &lt;b&gt;/);
  assert.match(html, /history-answer-skipped[^]*Skipped[^]*recorded the assumption/);
  assert.doesNotMatch(html, /Still open\?/);
});
