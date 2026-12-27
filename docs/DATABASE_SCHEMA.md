# Krikbuzz Live - Database Schema

All collections are defined with Mongoose in `server/src/models/`. The backend
reads `server/.env` (`MONGODB_URI`); local development uses
`mongodb://127.0.0.1:27017/krikbuzz_live`.

---

## 1. `users`

| Field | Type | Requirements | Notes |
|---|---|---|---|
| `name` | String | required, trim, 2–50 chars | Display name shown on the leaderboard |
| `email` | String | required, unique, lowercase, trim, email regex | Login identifier |
| `passwordHash` | String | required, `select: false` | bcrypt with 10 salt rounds; excluded from queries by default |
| `role` | String | enum `['fan', 'admin']`, default `'fan'` | Signup **always** creates `fan`; body-supplied roles are ignored. Admin is seeded via `scripts/seed-admin.js` |
| `createdAt`, `updatedAt` | Date | auto (`timestamps: true`) | |

**Indexes:** unique `{ email: 1 }`.

`toJSON` strips `passwordHash` and `__v`. `comparePassword(candidate)` is used by
the login route.

```json
{
  "_id": "ObjectId(...)",
  "name": "Demo Fan",
  "email": "fan@example.com",
  "role": "fan",
  "createdAt": "2026-12-21T10:30:00.000Z",
  "updatedAt": "2026-12-21T10:30:00.000Z"
}
```

---

## 2. `matches` — the single authoritative state

Exactly one document (`matchId: 'demo'`) in this demo. Every ball is applied
with a single `findOneAndUpdate` guarded by `latestSeq`, so concurrent writers
cannot both commit the same delivery.

| Field | Type | Default | Notes |
|---|---|---|---|
| `matchId` | String | `'demo'` | required, unique |
| `team1Name`, `team2Name` | String | `'India'`, `'Australia'` | Display names |
| `team1Squad`, `team2Squad` | [String] | `BAT-1…11`, `BOWL-1…11` | Stable player ids |
| `status` | String | `'live'` | enum `['live', 'break', 'completed']` |
| `cycle` | Number | `0` | Incremented by admin `reset`; predictions are scoped to it |
| `innings` | Number | `1` | 1 or 2 |
| `over` | Number | `1` | Current over within the innings (1-based) |
| `ball` | Number | `1` | Next legal-ball position (1–6); wides/no-balls do not advance it |
| `legalBalls` | Number | `0` | Legal balls in the current over (0–6) |
| `overRuns` | Number | `0` | Runs **including extras** in the current over; resets at over end |
| `runs`, `wickets` | Number | `0` | Authoritative score |
| `target` | Number | `null` | Set on innings change |
| `strikerId`, `nonStrikerId`, `bowlerId` | String | `BAT-1`, `BAT-2`, `BOWL-1` | Current players |
| `latestSeq` | Number | `0` | **Globally increasing; never resets**, even on `reset` or innings change |
| `lockedUntil` | Date | `null` | Single-owner simulator lease |
| `breakUntil` | Date | `null` | Scheduled break between innings |
| `createdAt`, `updatedAt` | Date | auto | |

**Indexes:** unique `{ matchId: 1 }`, `{ matchId: 1, innings: 1, over: 1 }`.

`toScore()` derives the public projection: `overs` as `"over.legalBalls"`,
`runRate`, `requiredRate` (innings 2), and the fields above. Clients receive
this projection; they never get lease/internal fields.

```json
{
  "matchId": "demo", "status": "live", "cycle": 0, "innings": 1,
  "over": 6, "ball": 3, "legalBalls": 3, "overs": "5.3",
  "runs": 132, "wickets": 0, "target": null, "runRate": "24.00",
  "latestSeq": 30, "team1Name": "India", "team2Name": "Australia"
}
```

---

## 3. `balls` — immutable delivery log

| Field | Type | Notes |
|---|---|---|
| `matchId` | String | required |
| `seq` | Number | required, globally increasing, gap-free |
| `cycle` | Number | Cycle in which the ball was bowled |
| `innings`, `over` | Number | 1–2, 1+ |
| `ball` | Number | Legal-ball position (1–6); unchanged for illegitimate deliveries |
| `legal` | Boolean | `false` for wide / no-ball |
| `runs` | Number | Runs off the bat |
| `extras` | Number | Extra runs |
| `extrasType` | String | enum `['wide', 'no-ball', 'bye', 'leg-bye']`, default `null` |
| `totalRuns` | Number | `runs + extras`; the value used for prediction buckets |
| `batsman`, `nonStriker`, `bowler` | String | Player ids |
| `wicket` | Boolean | default `false` |
| `dismissal` | String | enum `['bowled', 'caught', 'lbw', 'stumped', 'run out']`, default `null` |
| `playerOut`, `fielder` | String | default `null` |
| `type` | String | enum `['dot','1','2','3','FOUR','SIX','WICKET','WIDE','NO_BALL','BYE','LEG_BYE']`, required |
| `createdAt`, `updatedAt` | Date | auto |

**Indexes:** unique `{ matchId: 1, seq: 1 }` (name `uniq_match_seq`), plus
`{ matchId: 1, innings: 1, over: 1 }`.

`findBallsAfter(matchId, sinceSeq, limit)` and `getMatchBallsPage(...)` power
`GET /balls?since=seq` and the WS replay cursor. Both sort by `seq` ascending and
cap the page at 500.

```json
{
  "_id": "ObjectId(...)", "matchId": "demo", "seq": 11, "cycle": 0,
  "innings": 1, "over": 1, "ball": 3, "legal": true,
  "runs": 4, "extras": 0, "extrasType": null, "totalRuns": 4,
  "batsman": "BAT-1", "nonStriker": "BAT-2", "bowler": "BOWL-1",
  "wicket": false, "dismissal": null, "type": "FOUR"
}
```

---

## 4. `predictions` — Module 7

| Field | Type | Notes |
|---|---|---|
| `userId` | ObjectId (`User`) | required |
| `matchId` | String | required |
| `cycle`, `innings`, `over` | Number | Scope of the prediction |
| `bucket` | String | enum `['0-5', '6-10', '11+']` |
| `status` | String | enum `['pending', 'locked', 'scored', 'void']`, default `pending` |
| `points` | Number | 10 / 3 / 0; only the server scoring job writes this |
| `actualRuns`, `actualBucket` | Number / String | Result of the completed over |
| `correct` | Boolean | true when points = 10 |
| `lockedAt`, `lockedBallSeq` | Date / Number | First delivery of the over |
| `scoredAt` | Date | When the over was evaluated |
| `createdAt`, `updatedAt` | Date | auto |

**Status flow**

```
pending --[first ball persisted, incl. wide/no-ball]--> locked
locked  --[over completed]------------------------------> scored (10/3/0)
pending|locked --[over never completed / reset/pause]---> void (0)
```

**Indexes**

- unique `{ userId, matchId, cycle, innings, over }` — blocks simultaneous
  duplicate submissions at the DB level.
- `{ matchId, cycle, innings, over, status }` — scoring/void lookup.
- `{ matchId, status, userId }` — leaderboard + own history.

Scoring uses `findOneAndUpdate({ _id, status: { $in: ['pending','locked'] } }, …)`,
so it is idempotent: a repeated pass cannot double-award points. Only
`status: 'scored'` rows appear on the leaderboard.

---

## 5. `chats` — Module 8 moderated fan chat

Only messages that passed the full pipeline are stored. Rejected messages are
never written and never broadcast.

| Field | Type | Notes |
|---|---|---|
| `userId` | ObjectId (`User`) | required, author |
| `matchId` | String | required |
| `text` | String | required, trimmed, max 280 chars |
| `moderationStatus` | String | enum `['ok', 'fallback']`, required |
| `createdAt` | Date | default now |

**Indexes:** `{ matchId: 1, createdAt: 1 }` (`chat_match_created`) for paginated
history.

`moderationStatus` values:

- `ok` — an LLM provider explicitly returned `{"allowed":true}`.
- `fallback` — the provider was unavailable/failed/malformed, local rules
  allowed the message. Local abuse/link/spam/repeated-character rules still
  rejected suspicious content with 422.

```json
{
  "_id": "ObjectId(...)", "userId": "ObjectId(...)", "matchId": "demo",
  "text": "What a ball!", "moderationStatus": "ok",
  "createdAt": "2026-12-21T12:00:00.000Z"
}
```

`GET /api/matches/:id/chat` populates the author's `name` and returns a public
projection (`id`, `userId`, `username`, `text`, `moderationStatus`, `createdAt`).

---

## 6. `aiCommentaries` — Module 9 ball-by-ball AI commentary

One document per persisted ball. The unique index is the hard idempotency
guard: a duplicate commentary job can never insert or broadcast a second line.

| Field | Type | Notes |
|---|---|---|
| `matchId` | String | required |
| `seq` | Number | required; the ball `seq` this line describes |
| `text` | String | required, trim, max 400; validated ≤240 chars / 40 words |
| `status` | String | enum `['ai', 'fallback']`, required (exposed as `source` on the wire) |
| `provider` | String | `gemini` / `groq` / `openrouter` / `template` |
| `facts` | Mixed | structured facts used for generation (never broadcast) |
| `createdAt` | Date | default now |

**Indexes:**
- `{ matchId: 1, seq: 1 }` — unique, name `uniq_commentary_match_seq`
- `{ matchId: 1, createdAt: -1 }` — recent history

`status` values (mapped to `source` in REST history and WS events):

- `ai` — a provider returned text that passed validation (non-empty, short, all
  numbers present in the facts, no repeat of recent lines).
- `fallback` — deterministic template used after provider failure, timeout,
  invalid output, or queue overflow. The UI labels this honestly as `Template`.

```json
{
  "_id": "ObjectId(...)", "matchId": "demo", "seq": 1947,
  "text": "Dot ball from BOWL-10 to BAT-2, the score stays 187/4 at 21.2.",
  "status": "fallback", "provider": "template",
  "facts": { "type": "dot", "score": "187/4", "overBall": "21.2", "...": "..." },
  "createdAt": "2026-12-22T05:19:51.404Z"
}
```

`GET /api/matches/:id/commentary` returns the public projection using
`ballSeq` (never `seq`). The WS `commentary` event uses the same key.

---

## Module 10 "Ask the Match" — reads only

No new collection is written for Ask the Match. Every answer is computed on
demand from verified data:

- **Match state** (`matches`): score, overs, run rate, target, striker,
  non-striker, bowler, teams.
- **Ball aggregations** (`balls`, scoped to the current `matchId` + `cycle`):
  - top scorer — `$group` by `batsman`, `$sum` of `runs` (runs off bat),
    sorted descending;
  - leading wicket-taker — `$match { wicket: true, dismissal: { $ne:
    'run out' } }`, `$group` by `bowler`, count;
  - last over / last ball — latest ball by `seq`, then deliveries in that over.

The LLM never queries MongoDB or computes a statistic; it only receives the
resulting facts JSON. Answers are not persisted (history lives in the client
UI session).

---

## Design decisions

1. **`seq` is global and never reused.** Replay cursors and heartbeat checks
   rely on monotonic ordering across cycles.
2. **One authoritative match state.** Score, over and strike rotation live only
   in `matches`; no client value is trusted.
3. **Atomic writes.** `$inc` / `findOneAndUpdate` conditioned on `latestSeq`
   make the validate → compute → persist → broadcast sequence safe.
4. **Unique indexes as invariants.** Duplicate balls, duplicate predictions and
   duplicate commentary `(matchId, seq)` fail at the DB layer even if two
   requests/jobs race.
5. **Roles.** Signup forces `fan`; admin credentials are seeded out of band and
   never accepted from a public request body.
6. **Secrets stay in `server/.env`.** No password, JWT secret or AI key is sent
   to the client.
