import test from 'node:test';
import assert from 'node:assert/strict';
import { feedingAction, feedingClock, feedingNeedsAttention, feedingView } from '../public/cat-feeding.js';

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

test('Homey state uses Amsterdam day for the UTC check-off and rejects invalid dates', async () => {
  const { sharedFeedingState } = await import('../public/cat-feeding.js');
  const saved = sharedFeedingState({ version: 1, anchorDate: '2026-10-25',
    anchorPerson: 'Lieke', fedAt: '2026-10-25T18:03:00.000Z' });
  const view = feedingView(saved, clock('2026-10-25T18:04:00Z'));
  assert.equal(view.state, 'fed');
  assert.equal(view.fedMinute, 19 * 60 + 3);
  assert.equal(feedingView(saved, clock('2026-10-25T23:00:00Z')).person, 'Saar');
  assert.equal(sharedFeedingState({}), null);
  assert.throws(() => sharedFeedingState({ version: 1, anchorDate: '2026-02-30',
    anchorPerson: 'Lieke', fedAt: null }));
});

test('Homey receives only configured cat feeding commands and replies with pending until read back', async () => {
  const { createExtrasService } = await import('../extras.mjs');
  const paths = [];
  const service = createExtrasService({ address: 'http://homey.test', token: 'fixture',
    catFeedingVariable: 'roster', catFeedingFlows: { feed: 'mark-fed' } }, async (url, options) => {
    paths.push([new URL(url).pathname, options.method ?? 'GET']);
    return Response.json(options.method === 'POST' ? {} : { value: JSON.stringify({
      version: 1, anchorDate: '2026-11-30', anchorPerson: 'Lieke', fedAt: null,
    }) });
  });
  await assert.rejects(service.updateCatFeeding({ action: 'other-flow' }), { status: 400 });
  assert.deepEqual(await service.updateCatFeeding({ action: 'feed' }), { pending: true });
  assert.equal((await service.catFeeding()).state.person, 'Lieke');
  assert.deepEqual(paths, [
    ['/api/manager/flow/flow/mark-fed/trigger', 'POST'], ['/api/manager/logic/variable/roster', 'GET'],
  ]);
});

test('HomeyScript keeps check-off time on repeats and skips the reminder after a check-off', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../../homeyscript/energydeck-cat-feeding.js', import.meta.url), 'utf8');
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  const run = new AsyncFunction('args', 'Homey', 'global', 'wait', 'Date', source);
  let time = '2026-11-30T18:01:00.000Z';
  const FixtureDate = class extends Date {
    constructor(...args) { super(...(args.length ? args : [time])); }
    static now() { return new Date(time).getTime(); }
  };
  let value = JSON.stringify({ version: 1, anchorDate: '2026-11-30', anchorPerson: 'Lieke', fedAt: null });
  const locks = new Map();
  const settings = { get: key => locks.get(key), set: (key, val) => locks.set(key, val) };
  const homey = { logic: {
    getVariables: async () => ({ roster: { id: 'roster', name: 'EnergyDeck Cat Feeding', type: 'string' } }),
    getVariable: async () => ({ id: 'roster', value }),
    updateVariable: async request => { value = request.variable.value; },
  } };
  const command = input => run([input], homey, settings, () => Promise.resolve(), FixtureDate);
  assert.equal(await command('remind'), true);
  assert.equal((await command('feed')).changed, true);
  assert.equal(await command('remind'), false);
  time = '2026-11-30T19:00:00.000Z';
  assert.equal((await command('feed')).changed, false);
  assert.equal((await command('Saar')).changed, true);
  assert.equal(JSON.parse(value).fedAt, '2026-11-30T18:01:00.000Z');
  time = '2026-11-30T23:00:00.000Z';
  assert.equal((await command('preview')).person, 'Lieke');
  assert.equal(await command('remind'), true);
});

test('the attention accent starts at 18:00 and stops when the meal is checked off', () => {
  assert.equal(feedingNeedsAttention('neutral', 18 * 60), false);
  assert.equal(feedingNeedsAttention('due', 18 * 60 - 1), false);
  assert.equal(feedingNeedsAttention('due', 18 * 60), true);
  assert.equal(feedingNeedsAttention('overdue', 19 * 60), true);
  assert.equal(feedingNeedsAttention('fed', 20 * 60), false);
});
