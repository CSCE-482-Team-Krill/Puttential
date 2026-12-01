import { test } from 'node:test';
import assert from 'node:assert/strict';
import { betterResult, planCourseMerge } from '../src/backend/guest-merge-plan';
import type { MergeProgress, MergeRun, MergeSide } from '../src/backend/guest-merge-plan';

const at = (minute: number) => new Date(Date.UTC(2026, 10, 30, 12, minute));
const solved = (force: number, tiles = 2, tick = 600, path = 9000) => ({
  outcome: 'success',
  verification: 'verified',
  metrics: { forceCost: force, tileCount: tiles, completionTick: tick, pathLengthQ: path },
});
const missed = { outcome: 'miss', verification: 'verified', metrics: null };
function run(
  id: string,
  side: MergeSide,
  ordinal: number,
  minute: number,
  result: unknown = missed,
): MergeRun {
  return { id, side, attemptOrdinal: ordinal, startedAt: at(minute), state: 'saved', result };
}
function progress(
  attempts: number,
  first: number | null,
  best: unknown,
  revision = 3,
): MergeProgress {
  return {
    attemptsStarted: attempts,
    firstSolveAttempts: first,
    bestDaily: best,
    bestArchive: best,
    revision: BigInt(revision),
  };
}

test('a course only the device played moves over unchanged', () => {
  const best = solved(4);
  const plan = planCourseMerge(null, progress(2, 2, best), [
    run('d1', 'device', 1, 1),
    run('d2', 'device', 2, 2, best),
  ]);
  assert.deepEqual(
    [...plan.ordinals],
    [
      ['d1', 1],
      ['d2', 2],
    ],
  );
  assert.equal(plan.attemptsStarted, 2);
  assert.equal(plan.firstSolveAttempts, 2);
  assert.equal(plan.bestDaily, best);
  assert.equal(plan.revision, BigInt(4));
});

test('a later one-try solve on another device keeps the account’s earlier first solve', () => {
  const accountBest = solved(5);
  const deviceBest = solved(3);
  const plan = planCourseMerge(progress(3, 3, accountBest, 7), progress(1, 1, deviceBest, 2), [
    run('a1', 'account', 1, 1),
    run('a2', 'account', 2, 2),
    run('a3', 'account', 3, 3, accountBest),
    run('d1', 'device', 1, 10, deviceBest),
  ]);
  assert.equal(plan.firstSolveAttempts, 3, 'first solve stays at the account’s third start');
  assert.equal(plan.attemptsStarted, 4);
  assert.equal(plan.ordinals.get('d1'), 4);
  assert.equal(plan.bestDaily, deviceBest, 'the better result still counts');
  assert.equal(plan.bestArchive, deviceBest);
  assert.equal(plan.revision, BigInt(8));
});

test('failed account starts before a device solve count toward the first solve', () => {
  const best = solved(3);
  const plan = planCourseMerge(
    progress(5, null, null),
    progress(1, 1, best),
    [1, 2, 3, 4, 5]
      .map((n) => run(`a${n}`, 'account', n, n))
      .concat(run('d1', 'device', 1, 6, best)),
  );
  assert.equal(plan.firstSolveAttempts, 6);
  assert.equal(plan.bestDaily, best);
});

test('an earlier device solve wins even when the account solved later', () => {
  const deviceBest = solved(6);
  const accountBest = solved(4);
  const plan = planCourseMerge(progress(2, 2, accountBest), progress(2, 2, deviceBest), [
    run('d1', 'device', 1, 1),
    run('d2', 'device', 2, 2, deviceBest),
    run('a1', 'account', 1, 5),
    run('a2', 'account', 2, 6, accountBest),
  ]);
  assert.equal(plan.firstSolveAttempts, 2);
  assert.deepEqual(
    ['d1', 'd2', 'a1', 'a2'].map((id) => plan.ordinals.get(id)),
    [1, 2, 3, 4],
  );
  assert.equal(plan.bestDaily, accountBest);
});

test('interleaved starts are numbered by time', () => {
  const best = solved(4);
  const plan = planCourseMerge(progress(1, null, null), progress(2, 2, best), [
    run('d1', 'device', 1, 1),
    run('a1', 'account', 1, 2),
    run('d2', 'device', 2, 3, best),
  ]);
  assert.equal(plan.firstSolveAttempts, 3);
  assert.deepEqual(
    ['d1', 'a1', 'd2'].map((id) => plan.ordinals.get(id)),
    [1, 2, 3],
  );
});

test('no solve on either side leaves the first solve empty', () => {
  const plan = planCourseMerge(progress(1, null, null), progress(1, null, null), [
    run('a1', 'account', 1, 1),
    run('d1', 'device', 1, 2),
  ]);
  assert.equal(plan.firstSolveAttempts, null);
  assert.equal(plan.bestDaily, null);
  assert.equal(plan.attemptsStarted, 2);
});

test('better results compare force, tiles, time, then path; ties keep the account', () => {
  assert.deepEqual(betterResult(null, solved(3)), solved(3));
  const a = solved(3, 2, 700);
  const d = solved(3, 2, 600);
  assert.equal(betterResult(a, d), d);
  assert.equal(betterResult(d, a), d);
  const same = solved(3, 2, 600);
  assert.equal(betterResult(d, same), d);
  assert.deepEqual(betterResult(solved(2, 9), solved(3, 1)), solved(2, 9));
  assert.equal(betterResult(a, null), a);
  assert.equal(betterResult(null, null), null);
});
