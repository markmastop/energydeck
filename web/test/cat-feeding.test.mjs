import test from 'node:test';
import assert from 'node:assert/strict';
import { feedingAction, feedingClock, feedingView } from '../public/cat-feeding.js';

const clock = iso => feedingClock(new Date(iso));

test('cat feeding has no default and saves one evening check-off', () => {
  const before = clock('2026-11-30T15:59:00Z');
  const due = clock('2026-11-30T16:00:00Z');
  const overdue = clock('2026-11-30T18:00:00Z');
  assert.deepEqual(feedingView(null, overdue), { state: 'neutral', person: null });
  const assigned = feedingAction(null, before, 'Saar');
  assert.equal(feedingView(assigned, before).state, 'neutral');
  assert.equal(feedingAction(assigned, before, 'feed'), assigned);
  assert.equal(feedingView(assigned, due).state, 'due');
  assert.equal(feedingView(assigned, overdue).state, 'overdue');

  const saved = JSON.parse(JSON.stringify(feedingAction(assigned, overdue, 'feed')));
  assert.equal(feedingView(saved, overdue).fedMinute, 19 * 60);
  assert.equal(feedingAction(saved, overdue, 'feed'), saved);
  const swapped = feedingAction(saved, overdue, 'swap');
  assert.equal(feedingView(swapped, overdue).state, 'fed');
  assert.equal(feedingView(swapped, overdue).person, 'Lieke');
  assert.deepEqual(feedingView(swapped, clock('2026-11-30T23:00:00Z')), {
    state: 'neutral', person: 'Saar', next: 'Lieke', fedMinute: null,
  });
});

test('turns advance on Amsterdam calendar dates across daylight saving and New Year', () => {
  for (const [first, second, third] of [
    ['2026-03-28T23:15:00Z', '2026-03-29T22:15:00Z', '2026-03-30T22:15:00Z'],
    ['2026-10-24T22:15:00Z', '2026-10-25T23:15:00Z', '2026-10-26T23:15:00Z'],
    ['2026-12-30T23:15:00Z', '2026-12-31T23:15:00Z', '2027-01-01T23:15:00Z'],
  ]) {
    const origin = clock(first);
    assert.equal(origin.minute, 15);
    const assigned = feedingAction(null, origin, 'Lieke');
    assert.equal(feedingView(assigned, clock(second)).person, 'Saar');
    assert.equal(feedingView(assigned, clock(third)).person, 'Lieke');
  }
});
