/**
 * Ask the Match (Module 10, polished in Module 11) - AI Assistant chat UI.
 *
 * Chat-style history, suggested question chips, loading + error states with
 * retry, unauthorized handling and an honest provider badge (AI provider,
 * stats template, or match rules). Answers come from POST /api/matches/demo/ask
 * which is auth-protected.
 */
import { useEffect, useRef, useState } from 'react';
import api from '../api.js';
import {
  PageHeader,
  UnauthorizedState,
  errorMessage,
} from '../components/ui.jsx';

const MATCH_ID = 'demo';
const MAX_QUESTION_LENGTH = 300;
const REFUSAL = "I can't verify that from the match data.";

const SUGGESTIONS = [
  'What is the current score?',
  'Who is the top scorer?',
  'How many wickets have fallen?',
  "What's the current run rate?",
  'What happened in the last over?',
  'What was the last ball?',
  'Who is batting and bowling?',
  'Who is the leading wicket-taker?',
  'Give me the innings summary',
];

const GREETING = {
  id: 'greeting',
  role: 'assistant',
  text: 'Ask me about the live match — score, run rate, top scorer, last over and more. I answer only from verified match data.',
  provider: 'rules',
  at: null,
};

function providerLabel(provider) {
  if (provider === 'template') return 'stats template';
  if (provider === 'rules') return 'match rules';
  return provider || 'AI';
}

function providerClasses(provider) {
  if (provider === 'template') return 'border-amber-500/40 bg-amber-500/10 text-amber-300';
  if (provider === 'rules') return 'border-navy-600 bg-navy-800/70 text-slate-300';
  return 'border-indicator/40 bg-indicator/10 text-indicator';
}

function formatTime(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function askErrorMessage(err) {
  if (err?.response?.status === 429) {
    const retryAfter = err.response?.data?.retryAfter || err.response?.headers?.['retry-after'];
    const base = err.response?.data?.error || 'Too many questions. Please slow down.';
    return `${base}${retryAfter ? ` Try again in ${retryAfter}s.` : ''}`;
  }
  if (err?.code === 'ERR_NETWORK' || (!err?.response && err?.message === 'Network Error')) {
    return 'Could not reach the server. Check your connection and try again.';
  }
  return errorMessage(err, 'Could not reach the AI service. Please try again.');
}

export default function AIPage() {
  const [question, setQuestion] = useState('');
  const [messages, setMessages] = useState([GREETING]);
  const [loading, setLoading] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);
  const listRef = useRef(null);
  const nextIdRef = useRef(1);

  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [messages.length, loading]);

  const ask = async (rawQuestion, { addUser = true, replaceErrorId = null } = {}) => {
    const clean = String(rawQuestion || '').trim();
    if (!clean || loading) return;
    setLoading(true);

    if (addUser) {
      const userMessage = {
        id: `u-${nextIdRef.current++}`,
        role: 'user',
        text: clean,
        at: new Date().toISOString(),
      };
      setMessages((current) => [...current, userMessage]);
    }
    if (replaceErrorId) {
      setMessages((current) => current.filter((message) => message.id !== replaceErrorId));
    }
    setQuestion('');

    try {
      const { data } = await api.post(`/api/matches/${MATCH_ID}/ask`, { question: clean });
      setMessages((current) => [
        ...current,
        {
          id: `a-${nextIdRef.current++}`,
          role: 'assistant',
          text: data.answer || REFUSAL,
          provider: data.provider || 'template',
          intent: data.intent || null,
          at: new Date().toISOString(),
        },
      ]);
    } catch (err) {
      if (err?.response?.status === 401) {
        setSessionExpired(true);
        return;
      }
      setMessages((current) => [
        ...current,
        {
          id: `e-${nextIdRef.current++}`,
          role: 'error',
          text: askErrorMessage(err),
          retryQuestion: clean,
          at: new Date().toISOString(),
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const onSubmit = (event) => {
    event.preventDefault();
    ask(question);
  };

  const clearHistory = () => {
    if (loading) return;
    setMessages([GREETING]);
    setQuestion('');
  };

  if (sessionExpired) {
    return (
      <section className="mx-auto max-w-2xl animate-fade-in space-y-4" data-state="unauthorized">
        <PageHeader
          title="Ask the Match"
          description="Deterministic facts from MongoDB, optionally phrased by an AI provider."
        />
        <UnauthorizedState
          title="Session expired"
          message="Your session is no longer valid. Log in again to keep asking about verified match facts."
          from="/ask"
        />
      </section>
    );
  }

  const pageState = loading ? 'loading' : messages.length === 1 ? 'empty' : 'ready';

  return (
    <section className="mx-auto max-w-2xl animate-fade-in space-y-3" data-state={pageState}>
      <PageHeader
        title="Ask the Match"
        description="Deterministic facts from MongoDB, optionally phrased by an AI provider. No hallucinated stats."
        actions={messages.length > 1 && (
          <button type="button" onClick={clearHistory} disabled={loading} className="btn btn-outline btn-sm">
            Clear history
          </button>
        )}
      />

      {/* Answer history */}
      <div
        ref={listRef}
        className="card h-[22rem] space-y-3 overflow-y-auto p-3"
        aria-live="polite"
        aria-label="Answer history"
      >
        {messages.map((message) => {
          if (message.role === 'user') {
            return (
              <div key={message.id} className="flex justify-end">
                <div className="max-w-[85%] rounded-2xl rounded-br-sm border border-accent/40 bg-accent/20 px-3 py-2">
                  <p className="whitespace-pre-wrap text-sm text-slate-100">{message.text}</p>
                  <p className="mt-1 text-right text-[10px] text-slate-400">{formatTime(message.at)}</p>
                </div>
              </div>
            );
          }
          if (message.role === 'error') {
            return (
              <div key={message.id} data-message-role="error" className="flex justify-start">
                <div role="alert" className="max-w-[90%] rounded-2xl rounded-bl-sm border border-red-500/40 bg-red-500/10 px-3 py-2">
                  <p className="text-sm text-red-200">{message.text}</p>
                  <div className="mt-2 flex items-center gap-3">
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => ask(message.retryQuestion, { addUser: false, replaceErrorId: message.id })}
                      className="btn btn-outline btn-sm"
                    >
                      Retry
                    </button>
                    {message.at && <span className="text-[10px] text-slate-500">{formatTime(message.at)}</span>}
                  </div>
                </div>
              </div>
            );
          }
          return (
            <div key={message.id} className="flex justify-start">
              <div className="max-w-[90%] rounded-2xl rounded-bl-sm border border-navy-600 bg-navy-900/80 px-3 py-2">
                <div className="mb-1 flex items-center justify-between gap-3">
                  <span className="text-[10px] uppercase tracking-wide text-slate-500">
                    {message.intent ? message.intent.replace(/_/g, ' ') : 'Assistant'}
                  </span>
                  <div className="flex items-center gap-2">
                    <span className={`badge ${providerClasses(message.provider)}`}>
                      {providerLabel(message.provider)}
                    </span>
                    {message.at && <span className="text-[10px] text-slate-500">{formatTime(message.at)}</span>}
                  </div>
                </div>
                <p className="text-sm leading-relaxed text-slate-100">{message.text}</p>
              </div>
            </div>
          );
        })}

        {messages.length === 1 && !loading && (
          <p data-empty-hint="true" className="pt-6 text-center text-xs text-slate-500">
            No questions yet — pick a suggestion below or type your own.
          </p>
        )}

        {loading && (
          <div data-message-role="loading" className="flex justify-start">
            <div className="rounded-2xl rounded-bl-sm border border-navy-600 bg-navy-900/80 px-3 py-2 text-sm text-slate-300">
              <span className="inline-flex items-center gap-2">
                <span aria-hidden="true" className="inline-block h-2 w-2 animate-pulse rounded-full bg-indicator" />
                Checking match data…
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Suggested question chips */}
      <div className="flex flex-wrap gap-2" aria-label="Suggested questions">
        {SUGGESTIONS.map((suggestion) => (
          <button
            key={suggestion}
            type="button"
            disabled={loading}
            onClick={() => ask(suggestion)}
            className="rounded-full border border-navy-600 px-2.5 py-1 text-xs text-slate-300 transition-colors hover:border-accent hover:text-white disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          >
            {suggestion}
          </button>
        ))}
      </div>

      <form onSubmit={onSubmit} aria-busy={loading}>
        <label htmlFor="question" className="mb-1 block text-sm text-slate-300">Your question</label>
        <div className="flex gap-2">
          <input
            id="question"
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            maxLength={MAX_QUESTION_LENGTH}
            placeholder="e.g. Who is the top scorer?"
            disabled={loading}
            className="input min-w-0 flex-1"
          />
          <button type="submit" disabled={loading || !question.trim()} aria-busy={loading} className="btn btn-accent">
            {loading ? 'Thinking…' : 'Ask'}
          </button>
        </div>
        <p className="mt-1 text-[11px] text-slate-500">
          {question.length}/{MAX_QUESTION_LENGTH} characters · answers are only verified match facts
        </p>
      </form>
    </section>
  );
}
