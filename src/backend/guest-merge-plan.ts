/**
 * How one course's records combine when a device's guest progress is added to
 * an account. Pure: no database access, so the rules are unit tested.
 *
 * - Runs from both sides form one timeline ordered by start time and are
 *   renumbered 1, 2, 3, … so run numbers stay chronological.
 * - "First verified solve" is the earliest successful solve on that combined
 *   timeline, counting every start from either side before it. Solving again
 *   later on another device never lowers it.
 * - The best daily and best all-time results are each the better of the two.
 */

export type MergeSide = 'account' | 'device';

export type MergeProgress = {
  attemptsStarted: number;
  firstSolveAttempts: number | null;
  bestDaily: unknown;
  bestArchive: unknown;
  revision: bigint;
};

export type MergeRun = {
  id: string;
  side: MergeSide;
  attemptOrdinal: number;
  startedAt: Date;
  state: string;
  result: unknown;
};

export type MergePlan = {
  /** New attempt number for every run of this course, by run ID. */
  ordinals: Map<string, number>;
  attemptsStarted: number;
  firstSolveAttempts: number | null;
  bestDaily: unknown;
  bestArchive: unknown;
  revision: bigint;
};

type Metrics = {
  forceCost: number;
  tileCount: number;
  completionTick: number;
  pathLengthQ: number;
};

function metrics(result: unknown): Metrics | null {
  const m = (result as { metrics?: unknown } | null)?.metrics as
    Partial<Metrics> | null | undefined;
  return m &&
    [m.forceCost, m.tileCount, m.completionTick, m.pathLengthQ].every(
      (v) => typeof v === 'number' && Number.isFinite(v),
    )
    ? (m as Metrics)
    : null;
}

/** Ranking order without the attempts key, which is equal for both candidates. */
function key(m: Metrics) {
  return [m.forceCost, m.tileCount, m.completionTick, m.pathLengthQ];
}

/** The better of two saved results; ties keep the account's. */
export function betterResult(account: unknown, device: unknown): unknown {
  const a = metrics(account);
  const d = metrics(device);
  if (!d) return account ?? null;
  if (!a) return device;
  const ka = key(a);
  const kd = key(d);
  for (let i = 0; i < ka.length; i++)
    if (kd[i] !== ka[i]) return kd[i]! < ka[i]! ? device : account;
  return account;
}

const isSuccess = (run: MergeRun) =>
  run.state === 'saved' &&
  (run.result as { outcome?: unknown } | null)?.outcome === 'success' &&
  (run.result as { verification?: unknown } | null)?.verification === 'verified';

/** The run each side recorded as its first verified solve. */
function firstSolveRun(runs: MergeRun[], side: MergeSide, recorded: number | null) {
  const own = runs.filter((r) => r.side === side);
  if (recorded !== null) {
    const exact = own.find((r) => r.attemptOrdinal === recorded);
    if (exact) return exact;
  }
  // Recorded value without its run, or no record yet: fall back to the earliest verified solve.
  return recorded === null ? null : (own.filter(isSuccess).sort(byTime)[0] ?? null);
}

function byTime(a: MergeRun, b: MergeRun) {
  return (
    a.startedAt.getTime() - b.startedAt.getTime() ||
    (a.side === b.side ? 0 : a.side === 'account' ? -1 : 1) ||
    a.attemptOrdinal - b.attemptOrdinal ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

export function planCourseMerge(
  account: MergeProgress | null,
  device: MergeProgress,
  runs: MergeRun[],
): MergePlan {
  const ordered = [...runs].sort(byTime);
  const ordinals = new Map(ordered.map((run, index) => [run.id, index + 1]));
  const candidates = [
    account ? firstSolveRun(ordered, 'account', account.firstSolveAttempts) : null,
    firstSolveRun(ordered, 'device', device.firstSolveAttempts),
  ].filter((run): run is MergeRun => run !== null);
  const earliest = candidates.sort(byTime)[0];
  const attemptsStarted = Math.max(
    (account?.attemptsStarted ?? 0) + device.attemptsStarted,
    ordered.length,
  );
  return {
    ordinals,
    attemptsStarted,
    firstSolveAttempts: earliest ? ordinals.get(earliest.id)! : null,
    bestDaily: betterResult(account?.bestDaily ?? null, device.bestDaily),
    bestArchive: betterResult(account?.bestArchive ?? null, device.bestArchive),
    revision:
      (account && account.revision > device.revision ? account.revision : device.revision) +
      BigInt(1),
  };
}
