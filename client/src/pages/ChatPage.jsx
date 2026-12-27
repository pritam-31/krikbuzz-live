/** Fan Chat (Module 8, polished in Module 11): paginated history + live WS chat + moderation feedback. */
import { useCallback, useEffect, useRef, useState } from 'react';
import api from '../api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useMatchSocket } from '../hooks/useMatchSocket.js';
import {
  PageHeader,
  ConnectionBadge,
  LoadingState,
  ErrorState,
  EmptyState,
  UnauthorizedState,
  Skeleton,
  errorMessage,
  isUnauthorized,
} from '../components/ui.jsx';

const MATCH_ID = 'demo';
const PAGE_SIZE = 50;

function mergeMessages(...groups) {
  const byId = new Map();
  groups.flat().forEach((message) => {
    if (!message || !message.id) return;
    byId.set(String(message.id), message);
  });
  return [...byId.values()]
    .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt))
    .slice(-200);
}

function formatTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export default function ChatPage() {
  const { user, isAuthenticated } = useAuth();
  const [text, setText] = useState('');
  const [messages, setMessages] = useState([]);
  const [toast, setToast] = useState(null);
  const [sending, setSending] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [historyError, setHistoryError] = useState(null);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);
  const listRef = useRef(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const loadLatestHistory = useCallback(async ({ silent = false } = {}) => {
    if (!isAuthenticated) return;
    if (!silent) setLoadingHistory(true);
    setHistoryError(null);
    try {
      const { data } = await api.get(`/api/matches/${MATCH_ID}/chat`, {
        params: { page: 1, limit: PAGE_SIZE },
      });
      if (!mountedRef.current) return;
      // Keep any live WS message that arrived while history was loading.
      setMessages((current) => mergeMessages(data.messages || [], current));
      setPage(1);
      setHasMore(Boolean(data.hasMore));
    } catch (err) {
      if (!mountedRef.current) return;
      if (isUnauthorized(err)) {
        setSessionExpired(true);
        return;
      }
      if (silent) {
        setToast({ kind: 'error', title: 'History', text: errorMessage(err, 'Could not refresh chat history.') });
      } else {
        setHistoryError(err);
      }
    } finally {
      if (mountedRef.current && !silent) setLoadingHistory(false);
    }
  }, [isAuthenticated]);

  // Initial page of history (newest page, returned oldest -> newest).
  useEffect(() => {
    if (!isAuthenticated) {
      setLoadingHistory(false);
      return;
    }
    loadLatestHistory();
  }, [isAuthenticated, loadLatestHistory]);

  // Live chat events over the shared native-WS hook (reconnects automatically).
  const connection = useMatchSocket({
    matchId: MATCH_ID,
    enabled: isAuthenticated && !sessionExpired,
    getSince: () => null,
    onMessage: (message) => {
      if (message.type !== 'chat' || !message.text) return;
      setMessages((current) => mergeMessages(current, [message]));
    },
    onOpen: ({ reconnected }) => {
      // Fill any messages missed while disconnected.
      if (reconnected) loadLatestHistory({ silent: true });
    },
  });

  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [messages.length, loadingHistory]);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(timer);
  }, [toast]);

  const loadOlder = async () => {
    if (loadingOlder || !hasMore) return;
    setLoadingOlder(true);
    try {
      const nextPage = page + 1;
      const { data } = await api.get(`/api/matches/${MATCH_ID}/chat`, {
        params: { page: nextPage, limit: PAGE_SIZE },
      });
      if (!mountedRef.current) return;
      setMessages((current) => mergeMessages(data.messages || [], current));
      setPage(nextPage);
      setHasMore(Boolean(data.hasMore));
    } catch (err) {
      if (mountedRef.current) {
        if (isUnauthorized(err)) {
          setSessionExpired(true);
          return;
        }
        setToast({ kind: 'error', title: 'History', text: errorMessage(err, 'Could not load older messages.') });
      }
    } finally {
      if (mountedRef.current) setLoadingOlder(false);
    }
  };

  const send = async (event) => {
    event.preventDefault();
    const clean = text.trim();
    if (!clean || sending) return;
    if (clean.length > 280) {
      setToast({ kind: 'error', title: 'Too long', text: 'Messages must be 280 characters or fewer.' });
      return;
    }

    setSending(true);
    setToast(null);
    try {
      const { data } = await api.post(`/api/matches/${MATCH_ID}/chat`, { text: clean });
      // The WS broadcast also delivers this message; merge by id avoids a dup.
      setMessages((current) => mergeMessages(current, [data]));
      setText('');
    } catch (err) {
      const code = err.response?.status;
      const body = err.response?.data;
      if (code === 401) {
        setSessionExpired(true);
        return;
      }
      if (code === 422) {
        setToast({
          kind: 'error',
          title: 'Message rejected',
          text: body?.error || 'Please keep chat respectful and avoid links or spam.',
        });
      } else if (code === 429) {
        const retryAfter = err.response?.headers?.['retry-after'] || body?.retryAfter;
        setToast({
          kind: 'warn',
          title: 'Slow down',
          text: `Maximum 5 messages per 10 seconds.${retryAfter ? ` Try again in ${retryAfter}s.` : ''}`,
        });
      } else {
        setToast({
          kind: 'error',
          title: 'Not sent',
          text: errorMessage(err, 'Could not send your message. Your text is still in the box — try again.'),
        });
      }
    } finally {
      if (mountedRef.current) setSending(false);
    }
  };

  if (!isAuthenticated) {
    return (
      <section className="mx-auto max-w-xl animate-fade-in space-y-4" data-state="unauthorized">
        <PageHeader title="Fan chat" description="Be kind. Abusive messages, links and spam are rejected." />
        <UnauthorizedState
          title="Login required to chat"
          message="Log in to join the live fan chat with other fans."
          from="/chat"
        />
      </section>
    );
  }

  if (sessionExpired) {
    return (
      <section className="mx-auto max-w-xl animate-fade-in space-y-4" data-state="unauthorized">
        <PageHeader title="Fan chat" description="Be kind. Abusive messages, links and spam are rejected." />
        <UnauthorizedState
          title="Session expired"
          message="Your chat session is no longer valid. Log in again to keep chatting."
          from="/chat"
        />
      </section>
    );
  }

  const pageState = loadingHistory && messages.length === 0
    ? 'loading'
    : historyError && messages.length === 0
      ? 'error'
      : messages.length === 0
        ? 'empty'
        : 'ready';

  return (
    <section className="mx-auto max-w-xl animate-fade-in space-y-3" data-state={pageState}>
      <PageHeader
        title="Fan chat"
        description="Be kind. Abusive messages, links and spam are rejected."
        actions={<ConnectionBadge status={connection} />}
      />

      {toast && (
        <div
          role="alert"
          className={`flex items-start justify-between gap-3 rounded-lg border p-3 text-sm ${
            toast.kind === 'warn'
              ? 'border-amber-500/60 bg-amber-950/30 text-amber-200'
              : 'border-wicket/60 bg-red-950/30 text-red-200'
          }`}
        >
          <span><strong>{toast.title}:</strong> {toast.text}</span>
          <button type="button" onClick={() => setToast(null)} className="shrink-0 underline" aria-label="Dismiss message">
            Dismiss
          </button>
        </div>
      )}

      {connection === 'reconnecting' && (
        <p
          role="status"
          className="rounded-lg border border-wicket/50 bg-red-950/30 px-3 py-2 text-xs text-red-200"
        >
          Reconnecting to live chat… New messages will sync when the connection returns.
        </p>
      )}

      <div
        ref={listRef}
        aria-live="polite"
        aria-label="Chat messages"
        className="card h-[26rem] space-y-3 overflow-y-auto p-3"
      >
        {hasMore && messages.length > 0 && (
          <div className="text-center">
            <button
              type="button"
              onClick={loadOlder}
              disabled={loadingOlder}
              className="btn btn-outline btn-sm"
            >
              {loadingOlder ? 'Loading…' : 'Load older messages'}
            </button>
          </div>
        )}

        {loadingHistory && messages.length === 0 && (
          <LoadingState label="Loading chat history">
            <div aria-hidden="true" className="space-y-4 pt-2">
              {[0, 1, 2].map((index) => (
                <div key={index} className={`flex ${index % 2 === 0 ? 'justify-start' : 'justify-end'}`}>
                  <div className="w-2/3 space-y-2 rounded-lg border border-navy-700 bg-navy-800/50 p-3">
                    <Skeleton className="h-2.5 w-16" />
                    <Skeleton className="h-3.5 w-full" />
                  </div>
                </div>
              ))}
            </div>
          </LoadingState>
        )}

        {!loadingHistory && historyError && messages.length === 0 && (
          <ErrorState
            title="Could not load chat history"
            message={errorMessage(historyError)}
            onRetry={() => loadLatestHistory()}
            className="border-0 bg-transparent"
          />
        )}

        {!loadingHistory && !historyError && messages.length === 0 && (
          <EmptyState
            icon="💬"
            title="No messages yet"
            body="Say hello 👋 — be respectful, no links or spam."
            className="border-0 bg-transparent"
          />
        )}

        {messages.map((message) => {
          const own = String(message.userId) === String(user?.id);
          return (
            <article key={message.id} className={`flex ${own ? 'justify-end' : 'justify-start'}`}>
              <div className={`max-w-[85%] break-words rounded-lg border px-3 py-2 text-sm ${
                own
                  ? 'border-indicator/30 bg-indicator/15 text-indicator'
                  : 'border-navy-700 bg-navy-800 text-slate-200'
              }`}>
                <div className={`mb-1 flex items-center gap-2 text-[11px] ${own ? 'text-indicator/80' : 'text-slate-400'}`}>
                  <span className="font-semibold">{own ? 'You' : (message.username || 'Fan')}</span>
                  <time dateTime={message.createdAt}>{formatTime(message.createdAt)}</time>
                </div>
                <p className="whitespace-pre-wrap">{message.text}</p>
              </div>
            </article>
          );
        })}
      </div>

      <form onSubmit={send} className="space-y-2" aria-busy={sending}>
        <div className="flex gap-2">
          <label htmlFor="chat-text" className="sr-only">Message</label>
          <input
            id="chat-text"
            value={text}
            onChange={(event) => setText(event.target.value)}
            maxLength={280}
            autoComplete="off"
            placeholder="Type a comment…"
            disabled={sending}
            className="input min-w-0 flex-1"
          />
          <button type="submit" disabled={sending || !text.trim()} aria-busy={sending} className="btn btn-accent">
            {sending ? '…' : 'Send'}
          </button>
        </div>
        <div className="flex items-center justify-between text-xs text-slate-500">
          <span>5 messages / 10s · links &amp; abuse rejected</span>
          <span className="tabular-nums">{text.trim().length}/280</span>
        </div>
      </form>
    </section>
  );
}
