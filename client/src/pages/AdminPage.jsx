/**
 * Admin Dashboard (Module 11)
 *
 * Admin-only: match state, latestSeq, cycle, connected WebSocket clients,
 * simulator controls (POST /simulate), AI commentary queue stats + fallback
 * count, and recent runtime errors.
 *
 * Fans get a dedicated 403 page; the server also enforces the admin role on
 * both the stats endpoint and simulator actions.
 */
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../api.js';
import { useAuth } from '../context/AuthContext.jsx';
import {
  PageHeader,
  Badge,
  Stat,
  LoadingState,
  ErrorState,
  EmptyState,
  UnauthorizedState,
  ForbiddenState,
  Skeleton,
  errorMessage,
  errorStatus,
  isUnauthorized,
} from '../components/ui.jsx';

const MATCH_ID = 'demo';

const ACTIONS = [
  { action: 'pause', label: 'Pause', description: 'Stop the tick loop. Score and seq stay persisted.' },
  { action: 'resume', label: 'Resume', description: 'Continue ticking from the persisted seq.' },
  { action: 'step', label: 'Step one ball', description: 'Persist exactly one delivery right now.' },
  { action: 'reset', label: 'Reset scores', description: 'Open a new cycle and void pending predictions. seq never resets.' },
];

function AdminSkeleton() {
  return (
    <LoadingState label="Loading admin dashboard">
      <div className="space-y-4" aria-hidden="true">
        <div className="card-strong card-pad">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-2">
              <Skeleton className="h-3 w-20" />
              <Skeleton className="h-9 w-32" />
            </div>
            <Skeleton className="h-7 w-24 rounded-full" />
          </div>
          <div className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
            {Array.from({ length: 6 }).map((_, index) => (
              <Skeleton key={index} className="h-20 w-full rounded-lg" />
            ))}
          </div>
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <Skeleton className="h-72 w-full rounded-xl" />
          <Skeleton className="h-72 w-full rounded-xl" />
        </div>
        <Skeleton className="h-40 w-full rounded-xl" />
      </div>
    </LoadingState>
  );
}

export default function AdminPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { role, isAuthenticated, logout } = useAuth();
  const [notice, setNotice] = useState(null);

  const isAdmin = isAuthenticated && role === 'admin';

  const { data: stats, isLoading, error, refetch, isFetching, dataUpdatedAt } = useQuery({
    queryKey: ['adminStats', MATCH_ID],
    queryFn: async () => (await api.get(`/api/matches/${MATCH_ID}/admin/stats`)).data,
    enabled: isAdmin,
    refetchInterval: 2500,
    retry: 1,
  });

  const actionMutation = useMutation({
    mutationFn: (action) => api.post(`/api/matches/${MATCH_ID}/simulate`, { action }),
    onSuccess: (response, action) => {
      const data = response.data || {};
      const suffix = data.seq
        ? ` · seq #${data.seq}`
        : data.voidedPredictions
          ? ` · ${data.voidedPredictions} pending prediction${data.voidedPredictions === 1 ? '' : 's'} voided`
          : '';
      setNotice({ ok: true, text: `${action} applied${suffix}` });
      queryClient.invalidateQueries({ queryKey: ['adminStats', MATCH_ID] });
      queryClient.invalidateQueries({ queryKey: ['score', MATCH_ID] });
      queryClient.invalidateQueries({ queryKey: ['predictable', MATCH_ID] });
      queryClient.invalidateQueries({ queryKey: ['leaderboard', MATCH_ID] });
    },
    onError: (err, action) => {
      setNotice({ ok: false, text: err.response?.data?.error || `Could not apply ${action}.` });
    },
  });

  const run = (action) => {
    setNotice(null);
    actionMutation.mutate(action);
  };

  /* ---------------- 403 page for fans / non-admins ---------------- */
  if (!isAdmin) {
    return (
      <section className="mx-auto max-w-xl animate-fade-in space-y-4" data-state="forbidden">
        <ForbiddenState
          title="Admin access required"
          message="This dashboard is restricted to admin accounts. Server-side checks also return 403 for every non-admin request."
          action={(
            <>
              <Link to="/" className="btn btn-outline">Back to home</Link>
              <button
                type="button"
                onClick={() => {
                  logout();
                  navigate('/auth', { state: { from: '/admin' } });
                }}
                className="btn btn-secondary"
              >
                Sign in as admin
              </button>
            </>
          )}
        />
      </section>
    );
  }

  /* ---------------- loading / error / unauthorized states ---------------- */
  if (isLoading) {
    return (
      <section className="mx-auto max-w-5xl animate-fade-in space-y-4" data-state="loading">
        <PageHeader
          title="Admin dashboard"
          description="Match state, WebSocket connections, simulator controls and AI queue health."
        />
        <AdminSkeleton />
      </section>
    );
  }

  if (error) {
    if (isUnauthorized(error)) {
      return (
        <section className="mx-auto max-w-xl animate-fade-in space-y-4" data-state="unauthorized">
          <PageHeader title="Admin dashboard" />
          <UnauthorizedState
            title="Session expired"
            message="The server rejected your token. Log in again with an admin account."
            from="/admin"
          />
        </section>
      );
    }
    if (errorStatus(error) === 403) {
      return (
        <section className="mx-auto max-w-xl animate-fade-in space-y-4" data-state="forbidden">
          <PageHeader title="Admin dashboard" />
          <ForbiddenState
            title="Admin access required"
            message="The server rejected this request with 403 Forbidden."
            action={(
              <button
                type="button"
                onClick={() => {
                  logout();
                  navigate('/auth', { state: { from: '/admin' } });
                }}
                className="btn btn-secondary"
              >
                Sign in as admin
              </button>
            )}
          />
        </section>
      );
    }
    if (errorStatus(error) === 404) {
      return (
        <section className="mx-auto max-w-xl animate-fade-in space-y-4" data-state="empty">
          <PageHeader title="Admin dashboard" />
          <EmptyState
            icon="🏏"
            title="Match not found"
            body="The demo match does not exist yet. Resume the simulator to create it."
            action={<button type="button" onClick={() => refetch()} className="btn btn-outline">Retry</button>}
          />
        </section>
      );
    }
    return (
      <section className="mx-auto max-w-xl animate-fade-in space-y-4" data-state="error">
        <PageHeader title="Admin dashboard" />
        <ErrorState
          title="Could not load admin stats"
          message={errorMessage(error)}
          onRetry={() => refetch()}
        />
      </section>
    );
  }

  if (!stats) {
    return (
      <section className="mx-auto max-w-xl animate-fade-in space-y-4" data-state="empty">
        <PageHeader title="Admin dashboard" />
        <EmptyState
          icon="📊"
          title="No telemetry available"
          body="Stats have not been received yet."
          action={<button type="button" onClick={() => refetch()} className="btn btn-outline">Retry</button>}
        />
      </section>
    );
  }

  const match = stats.match || {};
  const simulator = stats.simulator || {};
  const queue = stats.commentary?.queue || {};
  const errors = Array.isArray(stats.errors) ? stats.errors : [];
  const busyAction = actionMutation.isPending ? actionMutation.variables : null;
  const isRunning = Boolean(simulator.running);
  const updatedLabel = dataUpdatedAt
    ? new Date(dataUpdatedAt).toLocaleTimeString([], { hour12: false })
    : null;

  return (
    <section className="animate-fade-in space-y-4" data-state="ready">
      <PageHeader
        title="Admin dashboard"
        description="Match state, WebSocket connections, simulator controls and AI queue health."
        actions={(
          <>
            <Badge tone="green">Auto-refresh · 2.5s</Badge>
            <button
              type="button"
              onClick={() => refetch()}
              disabled={isFetching}
              className="btn btn-outline btn-sm"
            >
              {isFetching ? 'Refreshing…' : 'Refresh'}
            </button>
          </>
        )}
      />

      {updatedLabel && <p className="-mt-2 text-xs text-slate-500">Last fetched {updatedLabel}</p>}

      {notice && (
        <p
          role="status"
          className={`rounded-lg border p-3 text-sm ${
            notice.ok
              ? 'border-indicator/40 bg-indicator/10 text-indicator'
              : 'border-wicket/50 bg-red-950/30 text-red-300'
          }`}
        >
          {notice.text}
        </p>
      )}

      {/* Match state */}
      <div className="card-strong card-pad">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs uppercase tracking-widest text-slate-400">
              {match.team1Name || 'India'} vs {match.team2Name || 'Australia'}
            </p>
            <p className="mt-1 text-3xl font-bold tabular-nums sm:text-4xl">
              {match.runs ?? 0}/{match.wickets ?? 0}
            </p>
            <p className="mt-1 text-sm text-slate-400">
              Overs <strong className="tabular-nums text-slate-200">{match.overs ?? '0.0'}</strong>
              {' · '}Innings {match.innings ?? 1}
              {' · '}
              {match.target ? `Target ${match.target}` : 'Batting first'}
              {' · '}RR <strong className="tabular-nums text-slate-200">{match.runRate ?? '0.00'}</strong>
            </p>
          </div>
          <div className="flex flex-col items-end gap-2">
            <Badge
              tone={match.status === 'live' ? 'green' : match.status === 'break' ? 'amber' : 'slate'}
            >
              <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${match.status === 'live' ? 'animate-pulse bg-indicator' : 'bg-slate-400'}`} />
              {(match.status || 'live').toUpperCase()}
            </Badge>
            <span className="text-xs text-slate-500">matchId: {match.matchId || MATCH_ID}</span>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          <Stat data-testid="stat-latest-seq" label="latestSeq" value={match.latestSeq ?? 0} />
          <Stat data-testid="stat-cycle" label="cycle" value={match.cycle ?? 0} />
          <Stat label="overs" value={match.overs ?? '0.0'} hint={`ball ${match.ball ?? 1} · ${match.legalBalls ?? 0} legal`} />
          <Stat label="striker" value={match.strikerId ?? '—'} />
          <Stat label="non-striker" value={match.nonStrikerId ?? '—'} />
          <Stat label="bowler" value={match.bowlerId ?? '—'} />
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Connections + simulator controls */}
        <div className="card card-pad">
          <h2 className="font-semibold">Connections &amp; simulator</h2>
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
            <Stat
              data-testid="stat-ws-connected"
              label="WS clients"
              value={stats.websocket?.connected ?? 0}
              hint={`${stats.websocket?.total ?? 0} online across matches`}
            />
            <Stat
              data-testid="stat-simulator"
              label="Simulator"
              value={isRunning ? 'Running' : 'Paused'}
              hint={`tick ${simulator.tickMs ?? '—'} ms`}
            />
            <Stat label="Overs / innings" value={simulator.oversPerInnings ?? '—'} hint={`match ${simulator.matchId || MATCH_ID}`} />
          </div>

          <div className="mt-4 grid gap-2 sm:grid-cols-2">
            {ACTIONS.map(({ action, label, description }) => {
              const disabled = actionMutation.isPending
                || (action === 'pause' && !isRunning)
                || (action === 'resume' && isRunning);
              return (
                <button
                  key={action}
                  type="button"
                  onClick={() => run(action)}
                  disabled={disabled}
                  aria-busy={busyAction === action || undefined}
                  className="rounded-lg border border-navy-600 bg-navy-800/60 p-3 text-left transition-colors hover:border-accent disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
                >
                  <span className="block text-sm font-semibold">
                    {busyAction === action ? 'Working…' : label}
                  </span>
                  <span className="mt-0.5 block text-xs text-slate-500">{description}</span>
                </button>
              );
            })}
          </div>

          <p className="mt-3 text-[11px] text-slate-500">
            Controls call <code>POST /api/matches/{MATCH_ID}/simulate</code> and are admin-only on the server.
          </p>
        </div>

        {/* AI queue stats */}
        <div className="card card-pad">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="font-semibold">AI commentary queue</h2>
              <p className="mt-0.5 text-[11px] text-slate-500">In-memory counters since process start.</p>
            </div>
            <Badge tone={queue.queued > 0 || queue.active > 0 ? 'amber' : 'slate'}>
              {queue.queued > 0 || queue.active > 0 ? 'Working' : 'Idle'}
            </Badge>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat data-testid="stat-queue-queued" label="Queued" value={queue.queued ?? 0} />
            <Stat label="Active" value={queue.active ?? 0} hint={`concurrency ${queue.concurrency ?? '—'}`} />
            <Stat
              data-testid="stat-fallback-count"
              label="Fallback count"
              value={stats.commentary?.fallbackCount ?? 0}
              hint="template lines stored"
            />
            <Stat label="AI lines" value={stats.commentary?.aiCount ?? 0} hint="provider lines stored" />
          </div>

          <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs sm:grid-cols-3">
            {[
              ['Enqueued', queue.enqueued],
              ['Completed', queue.completed],
              ['Dropped', queue.dropped],
              ['Retries', queue.retries],
              ['Failed', queue.failed],
              ['Duplicates', queue.duplicates],
            ].map(([label, value]) => (
              <div key={label} className="flex items-center justify-between gap-2 border-b border-navy-800/70 pb-1">
                <dt className="text-slate-500">{label}</dt>
                <dd className="font-semibold tabular-nums text-slate-300">{value ?? 0}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-3 text-[11px] text-slate-500">
            Queue max <span className="tabular-nums text-slate-400">{queue.maxQueue ?? '—'}</span>
            {' · '}overflow drops the oldest low-priority job to a template line.
          </p>
        </div>
      </div>

      {/* Last errors */}
      <div className="card card-pad">
        <h2 className="font-semibold">Last errors</h2>
        <p className="mt-0.5 text-[11px] text-slate-500">Last 20 runtime errors (newest first) since process start.</p>

        {errors.length === 0 ? (
          <EmptyState
            icon="✓"
            title="No errors recorded"
            body="Simulator, WebSocket, commentary queue and HTTP 500 errors will appear here."
            className="mt-3 border-0 bg-transparent p-2"
          />
        ) : (
          <ul className="mt-3 space-y-2" aria-label="Recent runtime errors">
            {errors.map((entry, index) => (
              <li
                key={`${entry.at}-${index}`}
                className="flex flex-wrap items-start gap-x-3 gap-y-1 rounded-lg border border-navy-700/80 bg-navy-950/50 px-3 py-2 text-xs"
              >
                <time dateTime={entry.at} className="shrink-0 tabular-nums text-slate-500">
                  {new Date(entry.at).toLocaleTimeString([], { hour12: false })}
                </time>
                <Badge tone={entry.scope === 'commentary' ? 'amber' : 'red'}>{entry.scope}</Badge>
                <span className="min-w-0 flex-1 break-words text-slate-300">{entry.message}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <p className="text-xs text-slate-500">
        Ticks are self-scheduled with setTimeout and protected by a MongoDB lease, so only one
        backend instance can own the simulator. Secrets are never sent to the browser.
      </p>
    </section>
  );
}
