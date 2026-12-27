/** Leaderboard - REST snapshot plus live `leaderboard` WebSocket events. */
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../api.js';
import { useMatchSocket } from '../hooks/useMatchSocket.js';
import {
  PageHeader,
  ConnectionBadge,
  LoadingState,
  ErrorState,
  EmptyState,
  Skeleton,
  errorMessage,
} from '../components/ui.jsx';

const QUERY_KEY = ['leaderboard', 'demo'];

export default function LeaderboardPage() {
  const queryClient = useQueryClient();

  const { data, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: QUERY_KEY,
    queryFn: async () => (await api.get('/api/matches/demo/leaderboard')).data,
    refetchInterval: 15000,
    retry: 1,
  });

  // The simulator broadcasts after every successful scoring pass. Apply it
  // directly to the query cache for an instant update.
  const connection = useMatchSocket({
    matchId: 'demo',
    getSince: () => null,
    onMessage: (msg) => {
      if (msg.type !== 'leaderboard' || msg.matchId !== 'demo') return;
      queryClient.setQueryData(QUERY_KEY, {
        leaderboard: msg.leaderboard || [],
        totalPlayers: msg.totalPlayers ?? 0,
        page: 1,
        limit: 50,
        totalPages: 1,
        updatedAt: msg.updatedAt,
      });
    },
    onOpen: ({ reconnected }) => {
      if (reconnected) refetch();
    },
  });

  const rows = data?.leaderboard || [];
  const pageState = isLoading ? 'loading' : error ? 'error' : rows.length === 0 ? 'empty' : 'ready';

  return (
    <section className="mx-auto max-w-3xl animate-fade-in space-y-4" data-state={pageState}>
      <PageHeader
        title="Leaderboard"
        description="Only scored predictions count. Updated live after every completed over."
        actions={(
          <>
            <ConnectionBadge status={connection} />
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

      {data?.updatedAt && (
        <p className="-mt-2 text-xs text-slate-500">
          Updated {new Date(data.updatedAt).toLocaleTimeString([], { hour12: false })}
        </p>
      )}

      {isLoading && (
        <LoadingState label="Loading leaderboard">
          <div className="card overflow-hidden" aria-hidden="true">
            <div className="flex gap-4 border-b border-navy-700 bg-navy-800/70 px-3 py-2.5">
              <Skeleton className="h-3 w-6" />
              <Skeleton className="h-3 w-24" />
              <Skeleton className="ml-auto h-3 w-12" />
              <Skeleton className="h-3 w-12" />
            </div>
            {Array.from({ length: 5 }).map((_, index) => (
              <div key={index} className="flex items-center gap-4 border-b border-navy-800 px-3 py-3.5 last:border-0">
                <Skeleton className="h-4 w-5" />
                <Skeleton className="h-4 w-32 max-w-[40%]" />
                <Skeleton className="ml-auto h-4 w-8" />
                <Skeleton className="h-4 w-8" />
              </div>
            ))}
          </div>
        </LoadingState>
      )}

      {!isLoading && error && (
        <ErrorState
          title="Could not load the leaderboard"
          message={errorMessage(error)}
          onRetry={() => refetch()}
        />
      )}

      {!isLoading && !error && rows.length === 0 && (
        <EmptyState
          icon="🏆"
          title="No scored predictions yet"
          body="Predict an over and wait for it to complete — points and rankings appear here automatically once an over is scored."
          action={<Link to="/predictions" className="btn btn-accent">Predict next over</Link>}
        />
      )}

      {!isLoading && !error && rows.length > 0 && (
        <div className="card overflow-hidden" data-state="ready">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-navy-800 text-xs uppercase tracking-wide text-slate-400">
                <tr>
                  <th scope="col" className="w-12 px-3 py-2 text-left">#</th>
                  <th scope="col" className="px-3 py-2 text-left">Fan</th>
                  <th scope="col" className="hidden px-3 py-2 text-right sm:table-cell">Exact</th>
                  <th scope="col" className="hidden px-3 py-2 text-right sm:table-cell">Scored</th>
                  <th scope="col" className="px-3 py-2 text-right text-indicator">Points</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-navy-800 bg-navy-900/60">
                {rows.map((row) => (
                  <tr key={row.userId} className={row.rank <= 3 ? 'bg-indicator/[0.04]' : ''}>
                    <td className="px-3 py-3 font-semibold tabular-nums text-slate-500">{row.rank}</td>
                    <td className="max-w-[10rem] truncate px-3 py-3 sm:max-w-none">{row.name}</td>
                    <td className="hidden px-3 py-3 text-right tabular-nums text-slate-400 sm:table-cell">{row.correctCount}</td>
                    <td className="hidden px-3 py-3 text-right tabular-nums text-slate-400 sm:table-cell">{row.totalScored}</td>
                    <td className="px-3 py-3 text-right font-bold tabular-nums text-indicator">{row.points}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="bg-navy-950/60 px-3 py-2 text-xs text-slate-500">
            {data.totalPlayers} ranked player{data.totalPlayers === 1 ? '' : 's'}
            {data.totalPages > 1 ? ` · page ${data.page}/${data.totalPages}` : ''}
          </p>
        </div>
      )}
    </section>
  );
}
