const simulator = require('../simulator/service.js');
const service = require('./commentaryService.js');
const { CommentaryQueue } = require('./commentaryQueue.js');
const { recordError } = require('../utils/runtimeMetrics.js');

const queue = new CommentaryQueue({
  concurrency: Number(process.env.COMMENTARY_CONCURRENCY) || 2,
  maxQueue: Number(process.env.COMMENTARY_QUEUE_MAX) || 20,
  timeoutMs: Number(process.env.COMMENTARY_JOB_TIMEOUT_MS) || 8000,
  // Hard cap at 2 retries as required by the spec.
  maxRetries: Math.min(
    Math.max(
      Number.isFinite(Number(process.env.COMMENTARY_MAX_RETRIES))
        ? Number(process.env.COMMENTARY_MAX_RETRIES)
        : 2,
      0
    ),
    2
  ),
  backoffMs: Number(process.env.COMMENTARY_RETRY_BACKOFF_MS) || 250,
  handler: service.generateAndStore,
  onExhausted: async (job, err) => {
    recordError('commentary', (err && err.message) || 'AI provider failed; template fallback stored');
    return service.storeFallback(job);
  },
  onDrop: async (job) => {
    recordError('commentary', 'queue overflow; oldest job dropped to template fallback');
    return service.storeFallback(job);
  },
  onError: (err) => {
    recordError('commentary', err);
    console.error('Commentary queue error:', err.message);
  },
});

let attached = false;

function isPriority(event) {
  const ball = event && event.ball;
  if (!ball) return false;
  return Boolean(
    ball.wicket ||
    ball.type === 'FOUR' ||
    ball.type === 'SIX' ||
    (event && event.completedOver)
  );
}

/** Synchronous, allocation-light listener. Safe to call from `events.emit`. */
function handleBallPersisted(event) {
  if (!event || !event.ball) return false;
  return queue.enqueue({
    ball: event.ball,
    match: event.match || {},
    overComplete: Boolean(event.completedOver),
    priority: isPriority(event) ? 1 : 0,
  });
}

function attach(events = simulator.events) {
  if (attached) return queue;
  attached = true;
  events.on('ball:persisted', handleBallPersisted);
  return queue;
}

function stop() {
  queue.stop();
}

module.exports = {
  queue,
  attach,
  stop,
  handleBallPersisted,
  isPriority,
};