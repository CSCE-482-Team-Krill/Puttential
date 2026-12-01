import { Prisma } from '../../generated/prisma/client';
import { planCourseMerge } from './guest-merge-plan';
import { centralDateString } from './puzzle-date';
import { prisma } from './prisma';

/**
 * Adding a device's anonymous guest progress to a signed-in account.
 *
 * Records move (never copy) from the device guest to the account's guest, so
 * no result is counted twice. The player picks which courses to add; course
 * rules live in guest-merge-plan.ts. The device guest stays anonymous and
 * keeps whatever was not added.
 */

/** Most courses one request lists or adds; keeps the transaction short. */
export const MERGE_LIMIT = 200;

export type DeviceCourse = {
  puzzleId: string;
  title: string;
  /** Daily date (America/Chicago), or null for a community course. */
  date: string | null;
  community: boolean;
  today: boolean;
  attemptsStarted: number;
  solved: boolean;
  bestForceCost: number | null;
  /** The account already has a record here; the better result will be kept. */
  inAccount: boolean;
};
export type DevicePreview = {
  courses: DeviceCourse[];
  maps: { id: string; title: string }[];
};

const json = (value: unknown) =>
  value === null || value === undefined ? Prisma.DbNull : (value as Prisma.InputJsonValue);

/** How much this device guest could add, for the Profile panel badge. */
export async function deviceSummary(deviceGuestId: string) {
  const [courses, maps] = await Promise.all([
    prisma.guestProgress.count({ where: { guestId: deviceGuestId } }),
    prisma.communityMap.count({ where: { authorId: deviceGuestId } }),
  ]);
  return { courses, maps };
}

export async function previewMerge(
  accountGuestId: string,
  deviceGuestId: string,
): Promise<DevicePreview> {
  const rows = await prisma.guestProgress.findMany({
    where: { guestId: deviceGuestId },
    include: {
      puzzle: {
        select: { id: true, title: true, date: true, communityMap: { select: { title: true } } },
      },
    },
    take: MERGE_LIMIT,
  });
  const shared = new Set(
    (
      await prisma.guestProgress.findMany({
        where: { guestId: accountGuestId, puzzleId: { in: rows.map((r) => r.puzzleId) } },
        select: { puzzleId: true },
      })
    ).map((r) => r.puzzleId),
  );
  const today = centralDateString();
  const courses = rows
    .map((row): DeviceCourse => {
      const date = row.puzzle.date ? row.puzzle.date.toISOString().slice(0, 10) : null;
      const best = (row.bestArchive as { metrics?: { forceCost?: unknown } } | null)?.metrics;
      return {
        puzzleId: row.puzzleId,
        title:
          row.puzzle.communityMap?.title || row.puzzle.title || (date ? `Daily ${date}` : 'Course'),
        date,
        community: !!row.puzzle.communityMap,
        today: date === today,
        attemptsStarted: row.attemptsStarted,
        solved: row.firstSolveAttempts !== null,
        bestForceCost: typeof best?.forceCost === 'number' ? best.forceCost : null,
        inAccount: shared.has(row.puzzleId),
      };
    })
    // Newest daily first, then community courses by title.
    .sort(
      (a, b) =>
        Number(a.community) - Number(b.community) ||
        (b.date ?? '').localeCompare(a.date ?? '') ||
        a.title.localeCompare(b.title),
    );
  const maps = await prisma.communityMap.findMany({
    where: { authorId: deviceGuestId },
    select: { id: true, title: true },
    orderBy: { createdAt: 'desc' },
    take: MERGE_LIMIT,
  });
  return { courses, maps };
}

/**
 * Moves the chosen courses (and, if asked, authored community maps) from the
 * device guest to the account's guest. Returns what was added.
 */
export async function mergeDeviceGuest(
  accountGuestId: string,
  deviceGuestId: string,
  selection: { puzzleIds: string[]; maps: boolean },
): Promise<{ courses: number; maps: number }> {
  if (accountGuestId === deviceGuestId) return { courses: 0, maps: 0 };
  const wanted = [...new Set(selection.puzzleIds)].slice(0, MERGE_LIMIT);
  return prisma.$transaction(
    async (tx) => {
      const ids = (
        await tx.guestProgress.findMany({
          where: { guestId: deviceGuestId, puzzleId: { in: wanted } },
          select: { puzzleId: true },
        })
      )
        .map((r) => r.puzzleId)
        .sort();
      // Same lock order as starting, verifying and renaming: courses, then guests.
      for (const id of ids)
        await tx.$queryRaw`SELECT puzzle_id FROM puzzles WHERE puzzle_id = ${id} FOR UPDATE`;
      for (const id of [accountGuestId, deviceGuestId].sort())
        await tx.$queryRaw`SELECT id FROM guests WHERE id = ${id} FOR UPDATE`;
      // Another account may have claimed this device guest a moment ago.
      if (await tx.authUser.findUnique({ where: { guestId: deviceGuestId }, select: { id: true } }))
        return { courses: 0, maps: 0 };

      let courses = 0;
      for (const puzzleId of ids) {
        const key = (guestId: string) => ({ guestId_puzzleId: { guestId, puzzleId } });
        const device = await tx.guestProgress.findUnique({ where: key(deviceGuestId) });
        if (!device) continue;
        const account = await tx.guestProgress.findUnique({ where: key(accountGuestId) });
        const runs = await tx.competitiveRun.findMany({
          where: { puzzleId, guestId: { in: [accountGuestId, deviceGuestId] } },
          select: {
            id: true,
            guestId: true,
            attemptOrdinal: true,
            startedAt: true,
            state: true,
            result: true,
          },
        });
        const plan = planCourseMerge(account, device, [
          ...runs.map((run) => ({
            ...run,
            side: run.guestId === accountGuestId ? ('account' as const) : ('device' as const),
          })),
        ]);
        for (const run of runs) {
          const ordinal = plan.ordinals.get(run.id)!;
          if (run.guestId !== accountGuestId || run.attemptOrdinal !== ordinal)
            await tx.competitiveRun.update({
              where: { id: run.id },
              data: {
                guestId: accountGuestId,
                attemptOrdinal: ordinal,
                revision: { increment: 1 },
              },
            });
        }
        const data = {
          attemptsStarted: plan.attemptsStarted,
          firstSolveAttempts: plan.firstSolveAttempts,
          bestDaily: json(plan.bestDaily),
          bestArchive: json(plan.bestArchive),
          revision: plan.revision,
        };
        await tx.guestProgress.delete({ where: key(deviceGuestId) });
        if (account) await tx.guestProgress.update({ where: key(accountGuestId), data });
        else
          await tx.guestProgress.create({ data: { guestId: accountGuestId, puzzleId, ...data } });
        // Leaderboard pages and cursors notice the change.
        await tx.puzzle.update({
          where: { id: puzzleId },
          data: { boardRevision: { increment: 1 } },
        });
        courses++;
      }
      const maps = selection.maps
        ? (
            await tx.communityMap.updateMany({
              where: { authorId: deviceGuestId },
              data: { authorId: accountGuestId },
            })
          ).count
        : 0;
      return { courses, maps };
    },
    { timeout: 25_000 },
  );
}
