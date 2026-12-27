/**
 * Live Match Centre - ball-by-ball feed over native WebSocket.
 *
 * Connect flow:
 *  1. REST GET /score gives the authoritative seq and snapshot.
 *  2. WS connects with ?since=<that seq> so only NEW balls arrive.
 *  3. On reconnect we reuse the latest seq we actually rendered, so replayed
 *     balls are de-duplicated and no delivery is counted twice.
 */
import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import api from '../api.js';
import { useMatchSocket } from '../hooks/useMatchSocket.js';
import {
  PageHeader,
  ConnectionBadge,
  LoadingState,
  ErrorState,
  EmptyState,
  UnauthorizedState,
  Skeleton,
  SkeletonLines,
  errorMessage,
  errorStatus,
  isUnauthorized,
} from '../components/ui.jsx';

function describeBall(ball) {
  const runs = Number(ball.totalRuns ?? (Number(ball.runs || 0) + Number(ball.extras || 0)));
  if (ball.wicket) {
    return `WICKET! ${ball.playerOut || ball.striker || 'batsman'} out${ball.dismissal ? ` (${ball.dismissal})` : ''}`;
  }
  const label = {
    dot: 'dot ball', FOUR: 'FOUR', SIX: 'SIX', WIDE: 'wide', NO_BALL: 'no-ball',
    BYE: 'bye', LEG_BYE: 'leg-bye', WICKET: 'wicket',
  }[ball.ballType] || `${runs} run${runs === 1 ? '' : 's'}`;
  return `${ball.innings}.${ball.over}.${ball.ball}: ${label} (${runs} run${runs === 1 ? '' : 's'})`;
}

function ballLabel(ball) {
  if (ball.wicket) return 'W';
  if (ball.ballType === 'FOUR') return '4';
  if (ball.ballType === 'SIX') return '6';
  if (ball.ballType === 'WIDE') return 'wd';
  if (ball.ballType === 'NO_BALL') return 'nb';
  const runs = Number(ball.totalRuns ?? (Number(ball.runs || 0) + Number(ball.extras || 0)));
  return runs === 0 ? '•' : String(runs);
}

function ballClass(ball) {
  if (ball.wicket) return 'bg-red-500/20 text-red-300 border-red-500/50';
  if (ball.ballType === 'FOUR' || ball.ballType === 'SIX') return 'bg-orange-500/20 text-orange-300 border-orange-500/50';
  if (ball.ballType === 'WIDE' || ball.ballType === 'NO_BALL') return 'bg-amber-500/15 text-amber-300 border-amber-500/40';
  return 'bg-navy-700 text-slate-300 border-navy-600';
}

/** Deduplicate by ballSeq and keep chronological order (oldest -> newest). */
function mergeCommentary(current, incoming) {
  const bySeq = new Map();
  [...current, ...incoming].forEach((item) => {
    if (!item || item.ballSeq == null || !item.text) return;
    const ballSeq = Number(item.ballSeq);
    if (!Number.isFinite(ballSeq)) return;
    bySeq.set(ballSeq, { ...item, ballSeq });
  });
  return [...bySeq.values()].sort((a, b) => a.ballSeq - b.ballSeq).slice(-60);
}

function LiveSkeleton() {
  return (
    <LoadingState label="Loading match">
      <div className="space-y-4" aria-hidden="true">
        <div className="card-strong card-pad">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="space-y-2">
              <Skeleton className="h-3 w-20" />
              <Skeleton className="h-10 w-32" />
            </div>
            <SkeletonLines lines={3} className="w-48" />
          </div>
          <div className="mt-4 grid grid-cols-3 gap-2">
            {Array.from({ length: 3 }).map((_, index) => (
              <Skeleton key={index} className="h-14 w-full rounded" />
            ))}
          </div>
        </div>
        <div className="card card-pad">
          <Skeleton className="mb-3 h-3 w-24" />
          <div className="flex gap-2">
            {Array.from({ length: 6 }).map((_, index) => (
              <Skeleton key={index} className="h-9 w-9 rounded-full" />
            ))}
          </div>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <Skeleton className="h-64 w-full rounded-xl" />
          <Skeleton className="h-64 w-full rounded-xl" />
        </div>
      </div>
    </LoadingState>
  );
}

export default function LiveMatchCentrePage() {
  const { matchId: routeId } = useParams();
  const matchId = routeId || 'demo';

  const {
    data: scoreData,
    isLoading,
    error: scoreError,
    refetch: refetchScore,
  } = useQuery({
    queryKey: ['score', matchId],
    queryFn: async () => (await api.get(`/api/matches/${matchId}/score`)).data.match,
    retry: 1,
  });

  const {
    data: commentaryHistory,
    isLoading: commentaryLoading,
    error: commentaryError,
    refetch: refetchCommentary,
  } = useQuery({
    queryKey: ['commentary', matchId],
    queryFn: async () => (await api.get(`/api/matches/${matchId}/commentary?limit=40`)).data.commentary,
    retry: 1,
    enabled: Boolean(scoreData),
  });

  const {
    data: leaderboardData,
    isLoading: leaderboardLoading,
    error: leaderboardError,
    refetch: refetchLeaderboard,
  } = useQuery({
    queryKey: ['leaderboard', matchId],
    queryFn: async () => (await api.get(`/api/matches/${matchId}/leaderboard`)).data,
    retry: 1,
    enabled: Boolean(scoreData),
    refetchInterval: 15000,
  });

  const [score, setScore] = useState(null);
  const [balls, setBalls] = useState([]);
  const [commentary, setCommentary] = useState([]);
  const [leaderboard, setLeaderboard] = useState([]);

  const scoreRef = useRef(null);
  const lastSeqRef = useRef(0);
  const latestRef = useRef('');
  const refetchCommentaryRef = useRef(refetchCommentary);
  const refetchLeaderboardRef = useRef(refetchLeaderboard);
  refetchCommentaryRef.current = refetchCommentary;
  refetchLeaderboardRef.current = refetchLeaderboard;

  // Reset local live state when the route match changes.
  useEffect(() => {
    setScore(null);
    setBalls([]);
    setCommentary([]);
    setLeaderboard([]);
    scoreRef.current = null;
    lastSeqRef.current = 0;
  }, [matchId]);

  // Seed the scoreboard from each fresh authoritative REST snapshot.
  useEffect(() => {
    if (!scoreData) return;
    scoreRef.current = { ...scoreData };
    lastSeqRef.current = Number(scoreData.latestSeq || 0);
    setScore({ ...scoreData });
    setBalls([]);
    setLeaderboard([]);
  }, [matchId, scoreData]);

  // Seed / refresh commentary history; live WS lines are merged, never replaced.
  useEffect(() => {
    if (Array.isArray(commentaryHistory)) {
      setCommentary((current) => mergeCommentary(current, commentaryHistory));
    }
  }, [commentaryHistory]);

  // Live ball / commentary / leaderboard events over the shared WS hook.
  const connection = useMatchSocket({
    matchId,
    enabled: Boolean(scoreData),
    getSince: () => lastSeqRef.current,
    onOpen: ({ reconnected }) => {
      // First open and every reconnect: fill any commentary lines missed offline.
      refetchCommentaryRef.current?.();
      if (reconnected) refetchLeaderboardRef.current?.();
    },
    onMessage: (msg) => {
      if (msg.type === 'ball') {
        if (msg.seq <= lastSeqRef.current) return; // replay de-duplication
        lastSeqRef.current = msg.seq;

        const total = Number(msg.totalRuns ?? (Number(msg.runs || 0) + Number(msg.extras || 0)));
        const legal = msg.legal !== false;
        const prev = scoreRef.current || {};
        const legalBalls = Number(prev.legalBalls || 0);
        const nextLegal = legal ? legalBalls + 1 : legalBalls;

        scoreRef.current = {
          ...prev,
          runs: Number(prev.runs || 0) + total,
          wickets: Number(prev.wickets || 0) + (msg.wicket ? 1 : 0),
          legalBalls: nextLegal % 6,
          over: nextLegal === 6 ? Number(msg.over || prev.over || 1) + 1 : Number(msg.over || prev.over || 1),
          strikerId: msg.striker || prev.strikerId,
          nonStrikerId: msg.nonStriker || prev.nonStrikerId,
          bowlerId: msg.bowler || prev.bowlerId,
          latestSeq: msg.seq,
        };
        setScore({ ...scoreRef.current });
        setBalls((current) => [...current, msg].slice(-50));
        latestRef.current = describeBall(msg);
        return;
      }

      if (msg.type === 'state') {
        scoreRef.current = { ...(scoreRef.current || {}), status: msg.status };
        setScore({ ...scoreRef.current });
        return;
      }
      if (msg.type === 'leaderboard') {
        setLeaderboard(Array.isArray(msg.leaderboard) ? msg.leaderboard : []);
        return;
      }
      if (msg.type === 'commentary') {
        // WS commentary uses `ballSeq` (never `seq`) plus a source badge.
        setCommentary((current) => mergeCommentary(current, [{
          id: `commentary-${msg.ballSeq}`,
          ballSeq: msg.ballSeq,
          text: msg.text,
          source: msg.source === 'ai' ? 'ai' : 'fallback',
          provider: msg.provider || null,
          createdAt: msg.createdAt || null,
        }]));
      }
    },
  });

  const pageState = isLoading
    ? 'loading'
    : scoreError
      ? (isUnauthorized(scoreError) ? 'unauthorized' : errorStatus(scoreError) === 404 ? 'empty' : 'error')
      : !scoreData
        ? 'empty'
        : 'ready';

  const rows = leaderboard.length > 0 ? leaderboard : (leaderboardData?.leaderboard || []);
  const overs = score ? `${Number(score.over || 1) - 1}.${score.legalBalls || 0}` : '0.0';
  const ballsFaced = score ? Math.max((Number(score.over || 1) - 1) + (score.legalBalls || 0) / 6, 1 / 6) : 1 / 6;
  const runRate = score ? (Number(score.runs || 0) / ballsFaced).toFixed(2) : '0.00';

  return (
    <section className="animate-fade-in space-y-4" data-state={pageState}>
      <div aria-live="polite" className="sr-only">{latestRef.current || ''}</div>

      <PageHeader
        title="Live Match Centre"
        description="Ball-by-ball feed over a native WebSocket, with AI commentary and live scoring."
        actions={scoreData ? (
          <ConnectionBadge
            status={connection}
            labels={{ live: 'Live feed', connecting: 'Connecting…', reconnecting: 'Reconnecting…' }}
          />
        ) : null}
      />

      {isLoading && <LiveSkeleton />}

      {!isLoading && scoreError && (isUnauthorized(scoreError) ? (
        <UnauthorizedState from={`/live/${matchId}`} />
      ) : errorStatus(scoreError) === 404 ? (
        <EmptyState
          icon="🏏"
          title="Match not found"
          body={`No match exists with id "${matchId}".`}
          action={<Link to="/" className="btn btn-outline">Back to home</Link>}
        />
      ) : (
        <ErrorState
          title="Score unavailable"
          message={errorMessage(scoreError)}
          onRetry={() => refetchScore()}
        />
      ))}

      {!isLoading && !scoreError && !scoreData && (
        <EmptyState
          icon="🏏"
          title="No match data"
          body="The live match will appear here once the simulator has created it."
          action={<button type="button" onClick={() => refetchScore()} className="btn btn-outline">Refresh</button>}
        />
      )}

      {connection === 'reconnecting' && scoreData && (
        <p
          role="status"
          className="rounded-lg border border-wicket/50 bg-red-950/30 px-3 py-2 text-sm text-red-200"
        >
          Connection lost — reconnecting to the live feed… Showing the last known score.
        </p>
      )}

      {!isLoading && !scoreError && scoreData && score && (
        <>
          <div className="card-strong card-pad">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="text-xs uppercase tracking-widest text-slate-400">{score.team1Name}</p>
                <p className="text-4xl font-bold tabular-nums">{score.runs}/{score.wickets}</p>
              </div>
              <div className="space-y-1 text-right text-sm text-slate-300">
                <p>{score.team2Name} · {score.target ? `target ${score.target}` : 'batting first'}</p>
                <p>Overs <strong className="tabular-nums">{overs}</strong> · RR <strong>{runRate}</strong></p>
                <p className="text-slate-500">Innings {score.innings} · cycle {score.cycle ?? 0} · seq #{score.latestSeq ?? 0}</p>
              </div>
            </div>
            <div className="mt-4 grid grid-cols-3 gap-2 text-xs">
              {[
                ['Striker', score.strikerId],
                ['Non-striker', score.nonStrikerId],
                ['Bowler', score.bowlerId],
              ].map(([label, value]) => (
                <div key={label} className="rounded bg-navy-950/60 p-2">
                  <p className="text-slate-500">{label}</p>
                  <p className="truncate font-medium text-slate-200" title={value}>{value || '—'}</p>
                </div>
              ))}
            </div>
          </div>

          <div className="card card-pad">
            <h2 className="mb-2 text-sm font-semibold text-slate-300">Last 6 balls</h2>
            <div className="flex flex-wrap gap-2" aria-label="Last six deliveries">
              {balls.slice(-6).map((ball) => (
                <span
                  key={ball.seq}
                  title={describeBall(ball)}
                  className={`grid h-9 w-9 place-items-center rounded-full border text-xs font-bold tabular-nums ${ballClass(ball)}`}
                >
                  {ballLabel(ball)}
                </span>
              ))}
              {balls.length === 0 && (
                <span data-panel-state="empty" className="text-sm text-slate-500">Waiting for first delivery…</span>
              )}
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="card card-pad" data-panel="commentary">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-300">AI Commentary</h2>
                <span className="text-[10px] text-slate-500">Gemini → backup → template</span>
              </div>

              {commentaryLoading && commentary.length === 0 && (
                <div data-panel-state="loading" aria-hidden="true" className="space-y-3">
                  {Array.from({ length: 3 }).map((_, index) => (
                    <SkeletonLines key={index} lines={2} />
                  ))}
                </div>
              )}

              {commentaryError && (
                <div role="alert" data-panel-state="error" className="flex items-center justify-between gap-2 rounded border border-wicket/40 bg-red-950/20 px-2 py-1.5 text-xs text-red-300">
                  <span>Commentary unavailable.</span>
                  <button type="button" onClick={() => refetchCommentary()} className="underline">Retry</button>
                </div>
              )}

              {!commentaryError && (
                <ul className="max-h-64 space-y-2 overflow-y-auto pr-1 text-sm" aria-label="AI ball-by-ball commentary">
                  {commentary.length === 0 && !commentaryLoading && (
                    <li data-panel-state="empty" className="italic text-slate-500">Commentary appears after each delivery…</li>
                  )}
                  {[...commentary].reverse().map((item) => (
                    <li key={item.ballSeq} className="flex gap-2 border-b border-navy-800/70 pb-2 last:border-0">
                      <span className="w-8 shrink-0 pt-0.5 text-[10px] tabular-nums text-slate-500">
                        #{item.ballSeq}
                      </span>
                      <span
                        className={`h-fit shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                          item.source === 'ai'
                            ? 'border-indicator/40 bg-indicator/10 text-indicator'
                            : 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                        }`}
                        title={item.source === 'ai'
                          ? `AI-generated${item.provider ? ` (${item.provider})` : ''}`
                          : 'Deterministic template (AI providers unavailable)'}
                      >
                        {item.source === 'ai' ? 'AI' : 'Template'}
                      </span>
                      <span className="text-slate-200">{item.text}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="card card-pad" data-panel="leaderboard">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-300">Top predictors</h2>
                <Link to="/leaderboard" className="text-xs text-accent hover:underline">Full table →</Link>
              </div>

              {leaderboardLoading && rows.length === 0 && !leaderboardError && (
                <div data-panel-state="loading" aria-hidden="true" className="space-y-3">
                  {Array.from({ length: 3 }).map((_, index) => (
                    <SkeletonLines key={index} lines={1} />
                  ))}
                </div>
              )}

              {leaderboardError && (
                <div role="alert" data-panel-state="error" className="flex items-center justify-between gap-2 rounded border border-wicket/40 bg-red-950/20 px-2 py-1.5 text-xs text-red-300">
                  <span>Leaderboard unavailable.</span>
                  <button type="button" onClick={() => refetchLeaderboard()} className="underline">Retry</button>
                </div>
              )}

              {!leaderboardError && rows.length === 0 && !leaderboardLoading && (
                <p data-panel-state="empty" className="text-sm text-slate-500">
                  No scored predictions yet. Scores appear when an over completes.
                </p>
              )}

              {rows.length > 0 && (
                <ol className="space-y-2 text-sm">
                  {rows.slice(0, 5).map((row) => (
                    <li key={row.userId} className="flex items-center gap-2">
                      <span className="w-6 tabular-nums text-slate-500">{row.rank}</span>
                      <span className="flex-1 truncate">{row.name}</span>
                      <span className="font-bold tabular-nums text-indicator">{row.points} pts</span>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <Link to="/predictions" className="btn btn-accent">Predict next over</Link>
            <Link to="/chat" className="btn btn-secondary">Join chat</Link>
            <Link to="/ask" className="btn btn-secondary">Ask Match</Link>
          </div>
        </>
      )}
    </section>
  );
}
