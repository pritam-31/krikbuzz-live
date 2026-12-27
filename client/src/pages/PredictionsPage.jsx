/**
 * Predictions (Module 7, polished in Module 11)
 *
 * The server decides the only predictable over. The client displays it and
 * submits an explicit innings/over with the chosen run bucket; the API
 * rejects stale, locked or duplicate submissions with 409.
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../api.js';
import { useAuth } from '../context/AuthContext.jsx';
import {
  PageHeader,
  Badge,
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

const BUCKETS = [
  { value: '0-5', label: '0–5 runs', hint: 'Dot balls / singles', exact: 10 },
  { value: '6-10', label: '6–10 runs', hint: 'One boundary + misc', exact: 10 },
  { value: '11+', label: '11+ runs', hint: 'Multiple boundaries', exact: 10 },
];

export default function PredictionsPage() {
  const queryClient = useQueryClient();
  const { isAuthenticated } = useAuth();
  const [bucket, setBucket] = useState('0-5');
  const [feedback, setFeedback] = useState(null);
  const [sessionExpired, setSessionExpired] = useState(false);

  const {
    data: target,
    isLoading: loadingTarget,
    error: targetError,
    refetch: refetchTarget,
  } = useQuery({
    queryKey: ['predictable', 'demo'],
    queryFn: async () => (await api.get('/api/matches/demo/predictable')).data.predictable,
    refetchInterval: 3000,
    retry: 1,
  });

  const {
    data: history = [],
    isLoading: loadingHistory,
    error: historyError,
    refetch: refetchHistory,
  } = useQuery({
    queryKey: ['myPredictions', 'demo'],
    queryFn: async () => (await api.get('/api/matches/demo/predictions')).data.predictions,
    enabled: isAuthenticated,
    retry: 1,
  });

  const mutation = useMutation({
    mutationFn: (payload) => api.post('/api/matches/demo/predictions', payload),
    onSuccess: (response) => {
      setFeedback({
        ok: true,
        text: `Locked in: ${response.data.prediction.bucket} for over ${response.data.prediction.over}.`,
      });
      queryClient.invalidateQueries({ queryKey: ['myPredictions', 'demo'] });
      queryClient.invalidateQueries({ queryKey: ['predictable', 'demo'] });
    },
    onError: (err) => {
      const code = err.response?.data?.code;
      if (errorStatus(err) === 401 || ['NO_TOKEN', 'INVALID_TOKEN', 'TOKEN_EXPIRED'].includes(code)) {
        setSessionExpired(true);
        return;
      }
      const messages = {
        OVER_NOT_PREDICTABLE: 'That over is already locked or not the next one. Refreshing the server-selected over.',
        DUPLICATE_PREDICTION: 'You already predicted this over. One entry per over.',
        INVALID_BUCKET: 'Choose one of the three allowed run buckets.',
        MATCH_NOT_FOUND: 'This match is no longer available.',
      };
      setFeedback({
        ok: false,
        text: messages[code] || errorMessage(err, 'Could not submit prediction.'),
      });
      if (code === 'OVER_NOT_PREDICTABLE' || code === 'DUPLICATE_PREDICTION') {
        refetchTarget();
        queryClient.invalidateQueries({ queryKey: ['myPredictions', 'demo'] });
      }
    },
  });

  const unauthorized = sessionExpired || !isAuthenticated || isUnauthorized(targetError) || isUnauthorized(historyError);
  const pageState = unauthorized ? 'unauthorized' : loadingTarget ? 'loading' : targetError ? 'error' : 'ready';

  const canSubmit = isAuthenticated && target?.status === 'live' && !mutation.isPending;
  const paused = Boolean(target) && target.status !== 'live';

  const submit = (event) => {
    event.preventDefault();
    if (!canSubmit || !target) return;
    setFeedback(null);
    mutation.mutate({ innings: target.innings, over: target.over, bucket });
  };

  if (unauthorized) {
    return (
      <section className="mx-auto max-w-2xl animate-fade-in space-y-4" data-state="unauthorized">
        <PageHeader title="Predict the next over" description="Pick the total runs in the next over — extras included." />
        <UnauthorizedState
          title="Login required to predict"
          message="Your session is missing or has expired. Log in again to submit predictions and see your history."
          from="/predictions"
        />
      </section>
    );
  }

  return (
    <section className="mx-auto max-w-2xl animate-fade-in space-y-4" data-state={pageState}>
      <PageHeader
        title="Predict the next over"
        description="Pick the total runs in the next over — extras included. The first ball locks entries; the over's completed total decides points."
      />

      <div className="card card-pad">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">Server-selected over</h2>
          {loadingTarget ? (
            <Skeleton className="h-7 w-40 rounded" />
          ) : target ? (
            <Badge tone={target.status === 'live' ? 'green' : 'amber'} className="tabular-nums">
              INNINGS {target.innings} · OVER {target.over} · {target.status}
            </Badge>
          ) : null}
        </div>

        {loadingTarget && (
          <LoadingState label="Finding the next over">
            <div aria-hidden="true" className="space-y-3">
              <div className="grid gap-2 sm:grid-cols-3">
                {Array.from({ length: 3 }).map((_, index) => (
                  <Skeleton key={index} className="h-24 w-full rounded-lg" />
                ))}
              </div>
              <Skeleton className="h-10 w-40 rounded-lg" />
            </div>
          </LoadingState>
        )}

        {!loadingTarget && targetError && (
          <ErrorState
            title="Could not load the predictable over"
            message={errorMessage(targetError)}
            onRetry={() => refetchTarget()}
          />
        )}

        {!loadingTarget && !targetError && !target && (
          <EmptyState
            icon="⏳"
            title="No live match right now"
            body="Predictions open automatically when the match is live."
            action={<button type="button" onClick={() => refetchTarget()} className="btn btn-outline">Refresh</button>}
          />
        )}

        {!loadingTarget && !targetError && target && (
          <form onSubmit={submit} aria-busy={mutation.isPending}>
            {paused && (
              <p role="status" className="mb-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-200">
                Predictions are paused while the match status is <strong>{target.status}</strong>. They reopen when the match is live again.
              </p>
            )}

            <fieldset disabled={!canSubmit} className="grid gap-2 sm:grid-cols-3">
              <legend className="sr-only">Run bucket</legend>
              {BUCKETS.map((option) => (
                <label
                  key={option.value}
                  className={`cursor-pointer rounded-lg border p-3 transition-colors focus-within:ring-2 focus-within:ring-accent focus-within:ring-offset-2 focus-within:ring-offset-navy-900 ${
                    bucket === option.value
                      ? 'border-indicator bg-indicator/10'
                      : 'border-navy-600 bg-navy-800/60 hover:border-navy-500'
                  } ${!canSubmit ? 'cursor-not-allowed opacity-60' : ''}`}
                >
                  <input
                    type="radio"
                    name="bucket"
                    value={option.value}
                    checked={bucket === option.value}
                    onChange={() => setBucket(option.value)}
                    className="sr-only"
                  />
                  <span className="block font-semibold">{option.label}</span>
                  <span className="mt-1 block text-xs text-slate-500">{option.hint}</span>
                  <span className="mt-2 block text-xs text-indicator">exact = {option.exact} pts</span>
                </label>
              ))}
            </fieldset>

            {feedback && (
              <p
                role={feedback.ok ? 'status' : 'alert'}
                className={`mt-3 rounded-lg border p-3 text-sm ${
                  feedback.ok
                    ? 'border-indicator/40 bg-indicator/10 text-indicator'
                    : 'border-wicket/50 bg-red-950/30 text-red-300'
                }`}
              >
                {feedback.text}
              </p>
            )}

            <button type="submit" disabled={!canSubmit} aria-busy={mutation.isPending} className="btn btn-primary mt-4 w-full sm:w-auto">
              {mutation.isPending ? 'Submitting…' : 'Lock prediction'}
            </button>
          </form>
        )}
      </div>

      <div className="card card-pad text-xs text-slate-400">
        <p className="mb-2 font-semibold text-slate-300">Scoring</p>
        <ul className="space-y-1">
          <li>Exact bucket → <strong className="text-indicator">10 points</strong></li>
          <li>Adjacent bucket (0-5 ↔ 6-10 or 6-10 ↔ 11+) → <strong>3 points</strong></li>
          <li>Two buckets apart (0-5 ↔ 11+) → <strong>0 points</strong></li>
          <li>Incomplete / voided over → <strong>0 points</strong>, never ranked</li>
        </ul>
      </div>

      <div className="card card-pad">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="font-semibold">Your predictions</h2>
          {historyError && !isUnauthorized(historyError) && (
            <button type="button" onClick={() => refetchHistory()} className="text-xs text-accent underline">
              Retry
            </button>
          )}
        </div>

        {loadingHistory ? (
          <LoadingState label="Loading your predictions">
            <div aria-hidden="true" className="space-y-3">
              {Array.from({ length: 3 }).map((_, index) => (
                <SkeletonLines key={index} lines={1} />
              ))}
            </div>
          </LoadingState>
        ) : historyError ? (
          <ErrorState
            title="Could not load your predictions"
            message={errorMessage(historyError)}
            onRetry={() => refetchHistory()}
          />
        ) : history.length === 0 ? (
          <EmptyState
            icon="🎯"
            title="No predictions yet"
            body="Lock a bucket above — your entries, status and points will appear here."
            className="border-0 bg-transparent p-2"
          />
        ) : (
          <ul className="space-y-2 text-sm">
            {history.slice(0, 12).map((prediction) => (
              <li
                key={prediction._id || `${prediction.cycle}-${prediction.innings}-${prediction.over}`}
                className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-navy-800 pb-2 last:border-0"
              >
                <span className="tabular-nums text-slate-400">
                  C{prediction.cycle} · {prediction.innings}.{prediction.over}
                </span>
                <span className="font-medium">{prediction.bucket}</span>
                <span className="ml-auto capitalize text-slate-400">{prediction.status}</span>
                {prediction.status === 'scored' && (
                  <span className="font-bold tabular-nums text-indicator">
                    +{prediction.points}
                    {prediction.actualRuns !== undefined && (
                      <span className="ml-1 text-[10px] font-normal text-slate-500">({prediction.actualRuns} runs)</span>
                    )}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      <Link to="/leaderboard" className="inline-block text-sm text-accent hover:underline">See leaderboard →</Link>
    </section>
  );
}
