import test from 'node:test';
import assert from 'node:assert/strict';
import {
  aggregatePrepStatus,
  isNextPrepStep,
  resolveAllowedPrepStations,
  selectEligiblePrepLines,
  type PrepLineState,
} from '../server/services/prepWorkflow.ts';

const lines: PrepLineState[] = [
  { id: 'food-1', station: 'KITCHEN', prepStatus: 'PENDING' },
  { id: 'drink-1', station: 'BAR', prepStatus: 'READY' },
  { id: 'drink-2', station: 'BAR', prepStatus: 'PENDING' },
];

test('BAR-only permission cannot batch-update KITCHEN or use an unauthorized scope', () => {
  const own = resolveAllowedPrepStations(['kitchen:write:BAR'], 'BAR');
  assert.equal(own.ok, true);
  if (own.ok) assert.deepEqual([...own.stations], ['BAR']);
  assert.deepEqual(resolveAllowedPrepStations(['kitchen:write:BAR'], 'KITCHEN'), {
    ok: false, error: 'STATION_FORBIDDEN',
  });
  assert.deepEqual(resolveAllowedPrepStations(['orders:read'], 'BAR'), {
    ok: false, error: 'NO_PERMISSION',
  });
});

test('invalid station scopes are rejected and full kitchen access may select either station', () => {
  assert.deepEqual(resolveAllowedPrepStations(['kitchen:write'], 'BAR/ KITCHEN'), {
    ok: false, error: 'INVALID_STATION',
  });
  const all = resolveAllowedPrepStations(['kitchen:write']);
  assert.equal(all.ok, true);
  if (all.ok) assert.deepEqual([...all.stations].sort(), ['BAR', 'KITCHEN']);
});

test('batch transition selects only eligible lines belonging to the selected station', () => {
  const bar = resolveAllowedPrepStations(['kitchen:write:BAR'], 'BAR');
  assert.equal(bar.ok, true);
  if (!bar.ok) return;
  assert.deepEqual(selectEligiblePrepLines(lines, bar.stations, 'PREPARING').map(x => x.id), ['drink-2']);
  assert.deepEqual(selectEligiblePrepLines(lines, bar.stations, 'SERVED').map(x => x.id), ['drink-1']);
  const kitchen = resolveAllowedPrepStations(['kitchen:write:KITCHEN'], 'KITCHEN');
  assert.equal(kitchen.ok, true);
  if (kitchen.ok) assert.deepEqual(selectEligiblePrepLines(lines, kitchen.stations, 'PREPARING').map(x => x.id), ['food-1']);
});

test('aggregate order remains open until every station line is served', () => {
  assert.equal(aggregatePrepStatus(['SERVED', 'PENDING']), 'IN_PREPARATION');
  assert.equal(aggregatePrepStatus(['SERVED', 'READY']), 'READY');
  assert.equal(aggregatePrepStatus(['SERVED', 'SERVED']), 'SERVED');
  assert.equal(aggregatePrepStatus(['PENDING', 'PENDING']), 'PENDING');
  assert.equal(aggregatePrepStatus([]), 'PENDING');
});

test('line-level progression is strictly sequential and idempotent transitions are not next steps', () => {
  assert.equal(isNextPrepStep('PENDING', 'PREPARING'), true);
  assert.equal(isNextPrepStep('PREPARING', 'READY'), true);
  assert.equal(isNextPrepStep('READY', 'SERVED'), true);
  assert.equal(isNextPrepStep('PENDING', 'SERVED'), false);
  assert.equal(isNextPrepStep('SERVED', 'READY'), false);
  assert.equal(isNextPrepStep('READY', 'READY'), false);
});
