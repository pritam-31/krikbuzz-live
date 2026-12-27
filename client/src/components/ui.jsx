/**
 * Shared design-system primitives (Module 11).
 *
 * Every page uses the same dark-navy surfaces, typography, buttons and state
 * components. State roots carry `data-state` so loading / empty / error /
 * unauthorized / forbidden / reconnecting states are explicit and testable.
 */
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';

/* ------------------------------------------------------------------ */
/* Errors                                                             */
/* ------------------------------------------------------------------ */
export function errorStatus(error) {
  return error?.response?.status ?? null;
}

export function isUnauthorized(error) {
  return errorStatus(error) === 401;
}

export function isForbidden(error) {
  return errorStatus(error) === 403;
}

/** Human-friendly message for axios errors without leaking internals. */
export function errorMessage(error, fallback = 'Something went wrong. Please try again.') {
  if (!error) return fallback;
  if (error.code === 'ERR_NETWORK' || (!error.response && error.message === 'Network Error')) {
    return 'Network error — could not reach the server. Check your connection.';
  }
  if (error.code === 'ECONNABORTED') {
    return 'Request timed out — the server took too long to respond.';
  }
  return error.response?.data?.error || error.message || fallback;
}

/* ------------------------------------------------------------------ */
/* Building blocks                                                    */
/* ------------------------------------------------------------------ */
export function Skeleton({ className = '' }) {
  return <span aria-hidden="true" className={`skeleton ${className}`} />;
}

export function SkeletonLines({ lines = 3, className = '' }) {
  const widths = ['w-full', 'w-11/12', 'w-4/5', 'w-2/3', 'w-3/4'];
  return (
    <div className={`space-y-2 ${className}`} aria-hidden="true">
      {Array.from({ length: lines }).map((_, index) => (
        <Skeleton key={index} className={`h-3 ${widths[index % widths.length]}`} />
      ))}
    </div>
  );
}

export function LoadingState({ label = 'Loading…', className = '', children }) {
  return (
    <div role="status" aria-live="polite" aria-busy="true" data-state="loading" className={className}>
      <span className="sr-only">{label}</span>
      {children}
    </div>
  );
}

export function PageHeader({ eyebrow, title, description, actions, className = '' }) {
  return (
    <header className={`flex flex-wrap items-start justify-between gap-3 ${className}`}>
      <div className="min-w-0">
        {eyebrow && (
          <p className="text-[11px] font-semibold uppercase tracking-widest text-indicator">{eyebrow}</p>
        )}
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{title}</h1>
        {description && <p className="mt-1 max-w-2xl text-sm text-slate-400">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

export function Badge({ children, tone = 'slate', className = '' }) {
  const tones = {
    slate: 'border-navy-600 bg-navy-800/70 text-slate-300',
    green: 'border-indicator/40 bg-indicator/10 text-indicator',
    amber: 'border-amber-500/40 bg-amber-500/10 text-amber-300',
    red: 'border-wicket/50 bg-red-950/30 text-red-300',
    blue: 'border-accent/40 bg-accent/10 text-accent',
  };
  return <span className={`badge ${tones[tone] || tones.slate} ${className}`}>{children}</span>;
}

export function Stat({ label, value, hint, className = '', ...rest }) {
  return (
    <div className={`rounded-lg border border-navy-700/80 bg-navy-950/50 p-3 ${className}`} {...rest}>
      <p className="stat-label">{label}</p>
      <p className="stat-value">{value ?? '—'}</p>
      {hint && <p className="mt-0.5 text-[11px] text-slate-500">{hint}</p>}
    </div>
  );
}

export function ConnectionBadge({ status = 'connecting', labels = {} }) {
  const defaultLabels = { live: 'Live', connecting: 'Connecting…', reconnecting: 'Reconnecting…' };
  const tone = status === 'live'
    ? 'border-indicator/40 bg-indicator/10 text-indicator'
    : status === 'reconnecting'
      ? 'border-wicket/50 bg-red-950/30 text-red-300'
      : 'border-amber-500/40 bg-amber-500/10 text-amber-300';
  const dot = status === 'live'
    ? 'bg-indicator animate-pulse'
    : status === 'reconnecting'
      ? 'bg-wicket'
      : 'bg-amber-400';
  return (
    <span role="status" aria-live="polite" data-state={status} className={`badge ${tone}`}>
      <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${dot}`} />
      {labels[status] || defaultLabels[status] || status}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Page states                                                        */
/* ------------------------------------------------------------------ */
export function ErrorState({ title = 'Could not load', message, onRetry, retryLabel = 'Retry', className = '' }) {
  return (
    <div role="alert" data-state="error" className={`card card-pad text-center ${className}`}>
      <div aria-hidden="true" className="mx-auto grid h-10 w-10 place-items-center rounded-full bg-wicket/15 text-lg text-wicket">
        !
      </div>
      <h2 className="mt-3 font-semibold text-slate-100">{title}</h2>
      {message && <p className="mt-1 break-words text-sm text-slate-400">{message}</p>}
      {onRetry && (
        <button type="button" onClick={onRetry} className="btn btn-outline mt-4">
          {retryLabel}
        </button>
      )}
    </div>
  );
}

export function EmptyState({ icon = '○', title, body, action, className = '' }) {
  return (
    <div role="status" data-state="empty" className={`card card-pad text-center ${className}`}>
      {icon && (
        <div aria-hidden="true" className="mx-auto grid h-10 w-10 place-items-center rounded-full bg-navy-800 text-lg text-slate-400">
          {icon}
        </div>
      )}
      {title && <h2 className="mt-3 font-semibold text-slate-200">{title}</h2>}
      {body && <p className="mx-auto mt-1 max-w-md text-sm text-slate-400">{body}</p>}
      {action && <div className="mt-4 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}

export function UnauthorizedState({
  title = 'Login required',
  message = 'Your session is missing or has expired. Log in again to continue.',
  from,
  className = '',
}) {
  const { logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const loginAgain = () => {
    logout();
    navigate('/auth', { state: { from: from || location.pathname } });
  };

  return (
    <div role="alert" data-state="unauthorized" className={`card card-pad text-center ${className}`}>
      <p className="text-[11px] font-semibold uppercase tracking-widest text-amber-300">401 · Unauthorized</p>
      <h2 className="mt-2 text-lg font-bold">{title}</h2>
      <p className="mx-auto mt-1 max-w-md text-sm text-slate-400">{message}</p>
      <button type="button" onClick={loginAgain} className="btn btn-accent mt-4">
        Log in again
      </button>
    </div>
  );
}

export function ForbiddenState({
  title = 'Admin access required',
  message = 'This page is restricted to admin accounts.',
  action,
  className = '',
}) {
  return (
    <div role="alert" data-state="forbidden" className={`card card-pad text-center ${className}`}>
      <p className="text-5xl font-black tracking-tight text-wicket/80 tabular-nums">403</p>
      <h2 className="mt-2 text-lg font-bold">{title}</h2>
      <p className="mx-auto mt-1 max-w-md text-sm text-slate-400">{message}</p>
      {action && <div className="mt-4 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}
