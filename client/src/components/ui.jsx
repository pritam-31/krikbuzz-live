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
          <p className="text-xs font-semibold uppercase tracking-widest text-accent">{eyebrow}</p>
        )}
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{title}</h1>
        {description && <p className="mt-1 max-w-2xl text-sm text-muted-token">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

export function Badge({ children, tone = 'slate', className = '' }) {
  const tones = {
    slate: 'border-token-strong bg-subtle text-token',
    green: 'border-accent-soft-border bg-accent-soft text-accent',
    amber: 'border-warning bg-warning-soft text-warning',
    red: 'border-danger bg-danger-soft text-danger',
    blue: 'border-accent-soft-border bg-accent-soft text-accent',
  };
  return <span className={`badge ${tones[tone] || tones.slate} ${className}`}>{children}</span>;
}

export function Stat({ label, value, hint, className = '', ...rest }) {
  return (
    <div className={`rounded-lg border border-token bg-subtle p-3 ${className}`} {...rest}>
      <p className="stat-label">{label}</p>
      <p className="stat-value">{value ?? '—'}</p>
      {hint && <p className="mt-0.5 text-xs text-faint-token">{hint}</p>}
    </div>
  );
}

export function ConnectionBadge({ status = 'connecting', labels = {} }) {
  const defaultLabels = { live: 'Live', connecting: 'Connecting…', reconnecting: 'Reconnecting…' };
  const tone = status === 'live'
    ? 'border-accent-soft-border bg-accent-soft text-accent'
    : status === 'reconnecting'
      ? 'border-danger bg-danger-soft text-danger'
      : 'border-warning bg-warning-soft text-warning';
  const dot = status === 'live'
    ? 'bg-indicator animate-pulse'
    : status === 'reconnecting'
      ? 'bg-wicket'
      : 'bg-warning';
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
      <div aria-hidden="true" className="mx-auto grid h-10 w-10 place-items-center rounded-full bg-danger-soft text-lg text-danger">
        !
      </div>
      <h2 className="mt-3 font-semibold text-token">{title}</h2>
      {message && <p className="mt-1 break-words text-sm text-muted-token">{message}</p>}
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
        <div aria-hidden="true" className="mx-auto grid h-10 w-10 place-items-center rounded-full bg-subtle text-lg text-muted-token">
          {icon}
        </div>
      )}
      {title && <h2 className="mt-3 font-semibold text-token">{title}</h2>}
      {body && <p className="mx-auto mt-1 max-w-md text-sm text-muted-token">{body}</p>}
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
      <p className="text-xs font-semibold uppercase tracking-widest text-warning">401 · Unauthorized</p>
      <h2 className="mt-2 text-lg font-bold">{title}</h2>
      <p className="mx-auto mt-1 max-w-md text-sm text-muted-token">{message}</p>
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
      <p className="text-5xl font-black tracking-tight text-danger tabular-nums">403</p>
      <h2 className="mt-2 text-lg font-bold">{title}</h2>
      <p className="mx-auto mt-1 max-w-md text-sm text-muted-token">{message}</p>
      {action && <div className="mt-4 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}
