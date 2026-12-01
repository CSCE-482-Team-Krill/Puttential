# Daily competitive API

Next.js serves all routes on the game origin with private, no-store responses. The runtime contract and validators live in `src/shared/puzzle-contracts.ts` and `src/shared/response-validation.ts`. Author solutions are never exposed. Player placements are exposed only through the replay endpoint after daily close; ordinary puzzle, leaderboard and run lifecycle responses omit them.

| Method      | Path                                                          | Behavior                                                                                          |
| ----------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| GET         | /api/puzzles/today                                            | Published Central-date course, immutable rules, availability and next midnight                    |
| GET         | /api/puzzles/by-date/YYYY-MM-DD                               | Published historical/current course; future dates are hidden                                      |
| POST        | /api/guest                                                    | Reuse or create an opaque HttpOnly guest session                                                  |
| GET / PATCH | /api/me                                                       | Read guest / update nickname with expectedGuestId                                                 |
| GET         | /api/me/progress?puzzleId=...                                 | Persisted starts, frozen first solve, best daily/archive and revisions                            |
| POST        | /api/runs                                                     | Idempotent counted start with expected guest, UUID request ID and canonical Placement             |
| GET         | /api/runs/by-request/requestId                                | Recover the current guest's ambiguous start                                                       |
| GET         | /api/runs/runId                                               | Read owned lifecycle and current availability; recover expired verification leases                |
| POST        | /api/runs/runId/complete                                      | Persist one immutable completion receipt, then perform server replay                              |
| GET         | /api/puzzles?month=YYYY-MM&limit=20&cursor=...                | Nonfuture archive summaries with current guest progress                                           |
| GET         | /api/puzzles/puzzleId/leaderboard?scope=daily&view=top&page=1 | Verified standings, numbered pages, ties, percentile, me and finality                             |
| GET         | /api/puzzles/puzzleId/replays/playerId?scope=daily            | Current best verified successful solution for the selected daily/archive board, after daily close |

Leaderboard scope is `daily` or `archive`; view is `top` or `around-me`. Pagination accepts 1–50 rows and either a 1-based `page` or a signed cursor bound to guest, puzzle, scope, view and board revision. Responses include `page`, `pageSize`, and `totalPages`; an initial `around-me` read selects the page containing the viewer. Cursor pagination remains backward-compatible. An invalidated cursor returns 409 BOARD_REVISION_CHANGED; a different cursor viewer returns 409 LEADERBOARD_VIEWER_CHANGED.

Leaderboard responses include `replayAccess: { available, unlocksAt }` for both scopes. All leaderboard best solutions, including existing saved solutions, are shared automatically once the original daily window closes at America/Chicago midnight, even while eligible verification is pending. Archive rankings remain open. Replay reads require a guest cookie and select the current best in one database snapshot; a player who improved since the standings loaded may return a newer best. Responses contain `viewerGuestId`, `puzzleId`, `scope`, `player`, `placement`, `result`, and `availability`, without guest secrets or run recovery data. Replay reads never start, complete or verify runs. Before unlock return 403 REPLAY_LOCKED; canceled courses return 410 PUZZLE_CANCELED; unavailable solutions return 404 NOT_FOUND. Playback requires matching level, rule and simulation versions; obsolete engines are not bundled for historical playback.

All guest-owned mutations include `expectedGuestId`, but ownership comes exclusively from the cookie. The server checks the configured exact origin; a submitted public guest ID cannot authenticate a write. Complete uses `{ expectedGuestId, kind: 'terminal' }` or an aborted/interrupted intent with a bounded observedTick. Claimed client success and score do not control replay.

Start and completion retries reuse their original identities and bodies. A conflicting reused request or completion returns 409. Starts commit an attempt ordinal before acknowledgment. Completion receipts capture database time before replay, so a lost response or crashed worker cannot change daily qualification. Best results, first-solve ordinal and terminal result save atomically.

Errors are `{ error, code, retryable }`, with 400/413/415 for malformed requests, 401 for missing guest, 403 for origin rejection, 404 for missing/unowned/future data, 409 for identity/content conflicts, 410 for canceled courses, 429 for admission limits and 503 for infrastructure unavailability. Retry-After accompanies 429/503.

The compatibility `POST /api/attempts` and `POST /api/solutions` routes retain their prototype payloads and write only legacy, unranked tables. They cannot populate competitive progress or standings. Do not use them for the daily frontend.

See [release and publishing](../../docs/iteration-two-release.md) for database setup, supported versions, capacity, worker recovery, cancellation and acceptance.

# Player statistics

`GET /api/me/stats` returns the current guest's profile statistics and up to 366 days of history (newest first). Shape: `PlayerStatsResponse` in `src/shared/puzzle-contracts.ts`.

- `stats`: games played and solved, daily solves, current and best streak, average daily percentile, best daily finish, top 10% / top 1% finishes, average first-solve attempts and average tiles.
- `days`: one entry per published course with status, first-solve attempts, best verified metrics, and daily rank, player count and percentile.
- `archiveRank` / `archivePlayers` / `archivePercentile` are the all-time standing (archive board), which includes late plays. Late plays never count toward streaks or the daily averages.
- Ranks and percentiles use the same score order and tie rule as the leaderboard. Percentile is the share of players ranked strictly below, so a one-player board is 0.
- A streak day is a verified success inside the course's original Central day. An unsolved today does not break the current streak until the day ends. Canceled courses are skipped; a date with no published course breaks the streak.
- `GET /api/puzzles?month=YYYY-MM` archive items carry the same six standing fields for each course, computed the same way.

# Community maps

`GET /api/community` lists published summaries with optional `cursor` pagination.
`GET /api/community/:id` reads a public playable map without its author solution.
`POST /api/community` verifies a solved editor document and publishes an immutable
map using the existing guest cookie, origin checks and a retryable request ID.
See [community publishing](../../docs/community-publishing.md) for the request and deployment details.

Community map details include a `competition` course with a null `date` and a
`communityMapId`. Its ID uses the same `/api/runs`, `/api/me/progress`, leaderboard,
and replay endpoints as daily courses. Community standings use `scope=archive`
(also the default when omitted for a community course) and stay open indefinitely.
Daily scope is rejected for community courses. Verified solves use the same force
cost, tile count, first-solve attempts, completion tick and path-length ranking,
ties, percentiles, viewer-bound pagination and best-run selection as daily play.
Community replays are available immediately after publication. Publishing an
author proof does not submit a ranked player run. The community leaderboard
migration backfills existing maps without changing their public URLs or adding
them to the daily calendar.

# Accounts

Accounts use [Better Auth](https://www.better-auth.com/) 1.7.20 inside the Next.js app; there is no separate auth server. `src/backend/auth.ts` configures it, `/api/auth/*` is its handler and `/api/account` summarizes the signed-in account for the Profile panel. Tables: `auth_users`, `auth_sessions`, `auth_accounts`, `auth_verifications` (migration `20261129000000_accounts`), plus `guests.account_deleted_at` (migration `20261130000000_account_deletion`).

| Method | Path                              | Behavior                                                                                                                                                                    |
| ------ | --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST   | /api/auth/sign-up/email           | `{ name, username, email, password, callbackURL }`; sends a confirmation link, no session yet; a registered email gets 422 EMAIL_TAKEN                                      |
| POST   | /api/auth/sign-in/email           | `{ email, password }`; 401 ACCOUNT_NOT_FOUND, PASSWORD_NOT_SET (Google-only) or INVALID_EMAIL_OR_PASSWORD; unconfirmed emails get 403 EMAIL_NOT_VERIFIED and a new link     |
| POST   | /api/auth/sign-in/username        | `{ username, password }`; usernames are case-insensitive                                                                                                                    |
| POST   | /api/auth/sign-in/social          | `{ provider: 'google', callbackURL, errorCallbackURL }` returns the Google URL                                                                                              |
| GET    | /api/auth/verify-email?token=...  | Confirms the email, signs in and redirects to `/?account=verified`                                                                                                          |
| POST   | /api/auth/send-verification-email | `{ email, callbackURL }` resends the confirmation link                                                                                                                      |
| POST   | /api/auth/request-password-reset  | `{ email, redirectTo }`; 404 EMAIL_NOT_FOUND for an unknown address                                                                                                         |
| POST   | /api/auth/reset-password          | `{ token, newPassword }`; signs out every session                                                                                                                           |
| POST   | /api/auth/update-user             | `{ username, displayUsername }`; a username can be set once (Google accounts start without)                                                                                 |
| POST   | /api/auth/change-password         | `{ currentPassword, newPassword, revokeOtherSessions }`                                                                                                                     |
| POST   | /api/auth/change-email            | `{ newEmail, callbackURL }`; emails a link to the new address and changes the email when it is opened; 422 EMAIL_TAKEN if another account uses it                           |
| POST   | /api/auth/link-social             | `{ provider: 'google', callbackURL, errorCallbackURL }` returns the Google URL; links that Google account to the signed-in account, even with a different email             |
| POST   | /api/auth/delete-user             | `{ password }`, or `{}` for Google-only accounts signed in within the last day (else 400 SESSION_EXPIRED); 400 INVALID_PASSWORD; see deletion below                         |
| POST   | /api/auth/sign-out                | Clears the session cookies                                                                                                                                                  |
| GET    | /api/account                      | `{ account: null \| AccountSummary, features: { email, google } }`; `account.device` counts guest progress on this device not yet in the account; refreshes session cookies |
| GET    | /api/account/merge                | This device's guest courses (`inAccount` marks ones the account also played) and authored community maps                                                                    |
| POST   | /api/account/merge                | `{ puzzleIds, maps }` moves the chosen courses (and maps) to the account; Origin-checked; returns `{ courses, maps }` added                                                 |

Better Auth checks the Origin against `APP_ORIGIN` (`BETTER_AUTH_URL` overrides it), returns `{ code, message }` errors, and in production rate-limits through `api_rate_limits`. Puttential tells players plainly whether an email or username has an account (a before-hook in `auth.ts`); Better Auth's default hides it. Sign-up, resend, reset and change-email requests are limited further because each sends email; mail also stops at 5 per address per hour and 90 per day for the whole site (Resend's free plan allows 100).

**Accounts own guests.** Every run, progress row and leaderboard entry still belongs to a guest. `auth_users.guest_id` links an account to exactly one guest; `/api/me` (which then includes `signedIn: true` and `account`, the `@username` or email the header shows) and every guest endpoint use that guest while a session cookie is valid. A new account adopts the anonymous guest of the device that created it (`pending_guest_id`) on its first signed-in request. On any other device, the device's anonymous guest keeps its records until the player adds them from Profile (`/api/account/merge`); the result panel invites guests to log in after a verified solve. Adding moves records, never copies them: runs from both sides are renumbered by start time, the first verified solve is the earliest on that combined timeline (counting every earlier start from either side), and the best daily and all-time results are each the better of the two. A guest owned by an account is unreachable through the `puttential_guest` cookie alone, so signing out returns the device to its own anonymous guest or a new one. If a generated `Player xxxxxx` nickname is still in use, linking replaces it with the username. Guest-owned writes keep the `expectedGuestId` check.

**Deleting an account** removes the `auth_users` row, its sign-in methods and sessions. Its guest stays, with its runs, progress, leaderboard entries and community maps: before deletion the guest gets a new random session hash, so no device cookie can reach it again, and afterwards `account_deleted_at` is set. Leaderboard and replay players then carry `accountDeleted: true` (the panels show "nickname (account deleted)"), and community map creator names get the same suffix. The deleting device continues as a new guest.

Configuration: `BETTER_AUTH_SECRET` (required in production), `RESEND_API_KEY` (required in production; without it, development prints links in the terminal), optional `EMAIL_FROM`, `EMAIL_REPLY_TO`, `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. Preview deployments use their own URL for links and trusted origins (`VERCEL_BRANCH_URL`, then `VERCEL_URL`; `BETTER_AUTH_URL` overrides), never offer Google, and print links to the runtime log when `RESEND_API_KEY` is unset. They need their own `BETTER_AUTH_SECRET` and a separate database; `PREVIEW_MIGRATE=1` makes Preview builds migrate it. Without a secret, the Profile panel reports accounts unavailable and guest play continues.
