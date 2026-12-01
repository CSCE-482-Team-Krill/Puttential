import { createHash } from 'node:crypto';
import type { CommunityMap, Guest, Prisma } from '../../generated/prisma/client';
import { prisma } from './prisma';
import { CompetitiveError, puzzleResponse } from './competitive';
import { convertCommunityImport, validateCommunityDocument } from '../shared/community-profile';
import { canonicalJson } from '../shared/community-canonical-json';
import { normalizePublicationMetadata } from '../shared/community-candidate';
import { decodeLevel } from '../game/levels/codec';
import { defaultRules, replayRun } from '../game/run-evaluation';
import { validateCommunityPlacement } from '../shared/community-placement';
import { DELETED_ACCOUNT_SUFFIX } from '../shared/account-rules';
import type {
  CommunityMapDetail,
  CommunityMapList,
  CommunityMapSummary,
} from '../shared/community-maps';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const json = (value: unknown) => value as Prisma.InputJsonValue;
const summarySelect = {
  id: true,
  title: true,
  description: true,
  creatorName: true,
  createdAt: true,
} as const;
/** Lists also read whether the creator's account was deleted, to mark the name. */
const listSelect = { ...summarySelect, author: { select: { accountDeletedAt: true } } } as const;
function summary(
  map: Pick<CommunityMap, keyof typeof summarySelect> & {
    author?: { accountDeletedAt: Date | null } | null;
  },
): CommunityMapSummary {
  return {
    id: map.id,
    title: map.title,
    description: map.description,
    creatorName: map.author?.accountDeletedAt
      ? `${map.creatorName}${DELETED_ACCOUNT_SUFFIX}`
      : map.creatorName,
    createdAt: map.createdAt.toISOString(),
  };
}

export async function listCommunityMaps(params: URLSearchParams): Promise<CommunityMapList> {
  const cursor = params.get('cursor');
  const query = (params.get('q') ?? '').trim();
  const creator = (params.get('creator') ?? '').trim();
  const published = params.get('published') ?? 'all';
  const sort = params.get('sort') ?? 'newest';
  if (
    query.length > 100 ||
    creator.length > 40 ||
    !['all', 'week', 'month'].includes(published) ||
    !['newest', 'oldest', 'title'].includes(sort)
  )
    throw new CompetitiveError(400, 'INVALID_FILTER', 'Invalid community search or filters.');
  if (cursor && !UUID.test(cursor))
    throw new CompetitiveError(400, 'INVALID_CURSOR', 'Invalid community page.');
  // Treat search text literally, including SQL LIKE wildcard characters.
  const contains = (value: string) => ({
    contains: value.replace(/[\\%_]/g, '\\$&'),
    mode: 'insensitive' as const,
  });
  const where: Prisma.CommunityMapWhereInput = {
    ...(query
      ? {
          OR: [
            { title: contains(query) },
            { description: contains(query) },
            { creatorName: contains(query) },
          ],
        }
      : {}),
    ...(creator ? { creatorName: contains(creator) } : {}),
    ...(published !== 'all'
      ? { createdAt: { gte: new Date(Date.now() - (published === 'week' ? 7 : 30) * 86400_000) } }
      : {}),
  };
  // A deleted/unknown cursor should return an empty page instead of a database error.
  if (
    cursor &&
    !(await prisma.communityMap.findUnique({ where: { id: cursor }, select: { id: true } }))
  )
    return { items: [], nextCursor: null };
  const maps = await prisma.communityMap.findMany({
    select: listSelect,
    where,
    orderBy:
      sort === 'title'
        ? [{ title: 'asc' }, { id: 'asc' }]
        : [
            { createdAt: sort === 'oldest' ? 'asc' : 'desc' },
            { id: sort === 'oldest' ? 'asc' : 'desc' },
          ],
    take: 21,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
  });
  return {
    items: maps.slice(0, 20).map(summary),
    nextCursor: maps.length > 20 ? maps[19]!.id : null,
  };
}

export async function readCommunityMap(id: string): Promise<CommunityMapDetail> {
  const map = UUID.test(id)
    ? await prisma.communityMap.findUnique({
        where: { id },
        include: { competition: true, author: { select: { accountDeletedAt: true } } },
      })
    : null;
  if (!map) throw new CompetitiveError(404, 'NOT_FOUND', 'This community map could not be found.');
  if (!map.competition)
    throw new CompetitiveError(
      503,
      'SERVICE_UNAVAILABLE',
      'Community standings are not ready. Please retry.',
    );
  return {
    ...summary(map),
    configuration: map.configuration as unknown as CommunityMapDetail['configuration'],
    rules: map.rules as unknown as CommunityMapDetail['rules'],
    competition: puzzleResponse(map.competition),
  };
}

/** MVP: verify in the Vercel request, then atomically insert an immutable map. */
export async function publishCommunityMap(guest: Guest, input: Record<string, unknown>) {
  if (typeof input.requestId !== 'string' || !UUID.test(input.requestId))
    throw new CompetitiveError(
      400,
      'INVALID_REQUEST',
      'A valid publishing request ID is required.',
    );
  const requestId = input.requestId;
  let document, level, rules, metadata;
  let placement;
  try {
    // Preview length does not affect simulation; keep existing editor imports publishable.
    document = validateCommunityDocument(
      convertCommunityImport(input.document, ['community-preview-limit']),
    );
    level = decodeLevel({ ...document.level, bounds: document.editor.arena.bounds });
    rules = defaultRules(level);
    metadata = normalizePublicationMetadata({
      title: input.title as string,
      description: input.description as string,
      creatorNameSnapshot: guest.nickname,
    });
    placement = validateCommunityPlacement(level, rules, input.placement);
  } catch (error) {
    throw new CompetitiveError(
      400,
      'INVALID_MAP',
      error instanceof Error ? error.message : 'Invalid map or solution.',
    );
  }
  // Exclude the mutable nickname so an acknowledged publication can still be retried after a rename.
  const submissionHash = createHash('sha256')
    .update(
      canonicalJson({
        document,
        placement,
        title: metadata.title,
        description: metadata.description,
      }),
    )
    .digest('hex');
  const key = { authorId_requestId: { authorId: guest.id, requestId } };
  const existing = await prisma.communityMap.findUnique({ where: key });
  const acknowledged = (map: CommunityMap) => {
    if (map.submissionHash !== submissionHash)
      throw new CompetitiveError(
        409,
        'REQUEST_CONFLICT',
        'This request already published a different map. Publish again with a new request ID.',
      );
    return { map: summary(map) };
  };
  if (existing) return acknowledged(existing);
  const checkQuota = async (tx: Prisma.TransactionClient) => {
    const [clock] = await tx.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AS now`;
    if (
      (await tx.communityMap.count({
        where: {
          authorId: guest.id,
          createdAt: { gte: new Date(clock!.now.getTime() - 3600_000) },
        },
      })) >= 10
    )
      throw new CompetitiveError(
        429,
        'RATE_LIMITED',
        'You can publish ten maps per hour. Please try again later.',
      );
  };
  await checkQuota(prisma);
  // Count every admitted replay, including failed proofs, across all server replicas.
  const rateKey = `community-publish:${guest.id}`;
  const admitted = await prisma.$queryRaw<{ count: number }[]>`
    INSERT INTO api_rate_limits (key, count, expires_at)
    VALUES (${rateKey}, 1, NOW() + interval '1 hour')
    ON CONFLICT (key) DO UPDATE SET
      count = CASE WHEN api_rate_limits.expires_at <= NOW() THEN 1 ELSE api_rate_limits.count + 1 END,
      expires_at = CASE WHEN api_rate_limits.expires_at <= NOW() THEN NOW() + interval '1 hour' ELSE api_rate_limits.expires_at END
    WHERE api_rate_limits.expires_at <= NOW() OR api_rate_limits.count < 30
    RETURNING count`;
  if (!admitted.length)
    throw new CompetitiveError(
      429,
      'RATE_LIMITED',
      'Too many solution checks. Please try again later.',
    );
  const result = await replayRun(level, placement, rules);
  if (result.outcome !== 'success')
    throw new CompetitiveError(
      422,
      'PROOF_FAILED',
      'The server could not solve this map with your test layout. Return to playtest, solve it, then publish again.',
    );
  return prisma.$transaction(async (tx) => {
    // Replay stays outside the transaction; serialize the final quota check and insert.
    await tx.$queryRaw`SELECT id FROM guests WHERE id = ${guest.id} FOR UPDATE`;
    const existing = await tx.communityMap.findUnique({ where: key });
    if (existing) return acknowledged(existing);
    await checkQuota(tx);
    const map = await tx.communityMap.create({
      data: {
        authorId: guest.id,
        requestId,
        submissionHash,
        title: metadata.title,
        description: metadata.description,
        creatorName: metadata.creatorNameSnapshot,
        configuration: json(level),
        rules: json(rules),
        authorSolution: json(placement),
      },
    });
    await tx.puzzle.create({
      data: {
        id: map.id,
        communityMapId: map.id,
        title: map.title,
        seed: '',
        difficulty: 0,
        configuration: json(map.configuration),
        rules: json(map.rules),
        authorSolution: json(map.authorSolution),
      },
    });
    return acknowledged(map);
  });
}
