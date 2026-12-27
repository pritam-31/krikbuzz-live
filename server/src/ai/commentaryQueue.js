class CommentaryQueue {
  constructor(options = {}) {
    this.concurrency = Math.max(1, Number(options.concurrency) || 2);
    this.maxQueue = Math.max(1, Number(options.maxQueue) || 20);
    this.timeoutMs = Math.max(1, Number(options.timeoutMs) || 8000);
    this.maxRetries = Math.max(0, Number(options.maxRetries ?? 2));
    this.backoffMs = Math.max(1, Number(options.backoffMs) || 250);

    this.handler = options.handler;
    this.onExhausted = options.onExhausted || (async () => {});
    this.onDrop = options.onDrop || this.onExhausted;
    this.onError = options.onError || ((err) => console.error('Commentary queue error:', err.message));

    this.queue = [];
    this.active = 0;
    this.seen = new Set();   // queued, active or waiting for a retry
    this.done = new Set();   // recently finished (bounded memory)
    this.timers = new Set();
    this.stopped = false;

    this.stats = {
      enqueued: 0,
      completed: 0,
      dropped: 0,
      retries: 0,
      failed: 0,
      duplicates: 0,
    };
  }

  get size() {
    return this.queue.length;
  }

  get activeCount() {
    return this.active;
  }

  keyFor(job) {
    const ball = job && job.ball;
    return ball ? `${ball.matchId}:${ball.seq}` : null;
  }

  /**
   * Add a job. Returns false for a duplicate / stopped queue.
   * Never awaits provider or DB work.
   */
  enqueue(job) {
    if (this.stopped || !job || !job.ball) return false;

    const key = this.keyFor(job);
    if (!key) return false;
    if (this.seen.has(key) || this.done.has(key)) {
      this.stats.duplicates += 1;
      return false;
    }

    // Bound the backlog: drop the oldest non-priority job (or the oldest job
    // if everything is high priority) straight to the template fallback.
    while (this.queue.length >= this.maxQueue) {
      if (!this.dropOldest()) break;
    }

    this.queue.push({
      ...job,
      key,
      priority: job.priority ? 1 : 0,
      attempts: 0,
    });
    this.seen.add(key);
    this.stats.enqueued += 1;
    this.pump();
    return true;
  }

  /** Remove one job to make room. Prefers the oldest low-priority job. */
  dropOldest() {
    if (!this.queue.length) return null;
    let index = this.queue.findIndex((job) => job.priority === 0);
    if (index === -1) index = 0;

    const [job] = this.queue.splice(index, 1);
    this.seen.delete(job.key);
    this.done.add(job.key);
    this.stats.dropped += 1;

    // Persist the fallback immediately; do not wait for it.
    this.runDetached(this.onDrop, job);
    return job;
  }

  /** High-priority jobs first, then FIFO. */
  nextJob() {
    if (!this.queue.length) return null;
    let index = this.queue.findIndex((job) => job.priority === 1);
    if (index === -1) index = 0;
    return this.queue.splice(index, 1)[0];
  }

  pump() {
    while (!this.stopped && this.active < this.concurrency && this.queue.length) {
      const job = this.nextJob();
      this.active += 1;
      this.run(job)
        .catch((err) => this.onError(err, job))
        .finally(() => {
          this.active -= 1;
          this.pump();
        });
    }
  }

  async run(job) {
    try {
      const result = await this.withTimeout(this.handler(job), this.timeoutMs);

      if (result && result.duplicate) this.stats.duplicates += 1;
      
      this.stats.completed += 1;
      this.finish(job);

      return result;
    } catch (err) {
      
      const backlogged = this.queue.length >= Math.max(1, Math.ceil(this.maxQueue / 2));

      if (!this.stopped && !backlogged && job.attempts < this.maxRetries) {
        job.attempts += 1;
        this.stats.retries += 1;
        const delay = this.backoffMs * (2 ** (job.attempts - 1));
        this.scheduleRetry(job, delay);
        return null;
      }

      this.stats.failed += 1;
      this.seen.delete(job.key);
      await this.runDetached(this.onExhausted, job, err);
      this.finish(job);
      return null;
    }
  }

  scheduleRetry(job, delay) {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      if (this.stopped) {
        this.seen.delete(job.key);
        return;
      }
      this.queue.push(job);
      this.pump();
    }, delay);
    this.timers.add(timer);
  }

  finish(job) {
    this.seen.delete(job.key);
    this.done.add(job.key);
    if (this.done.size > 500) {
      const oldest = this.done.values().next().value;
      this.done.delete(oldest);
    }
  }

  withTimeout(promise, ms) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const err = new Error(`Commentary job timed out after ${ms}ms`);
        err.code = 'JOB_TIMEOUT';
        reject(err);
      }, ms);

      Promise.resolve(promise).then(
        (value) => { clearTimeout(timer); resolve(value); },
        (err) => { clearTimeout(timer); reject(err); }
      );
    });
  }

  async runDetached(fn, job, err) {
    try {
      await fn(job, err);
    } catch (error) {
      this.onError(error, job);
    }
  }

  /** Drop pending work (shutdown / tests). Active jobs are allowed to finish. */
  stop() {
    this.stopped = true;
    this.timers.forEach((timer) => clearTimeout(timer));
    this.timers.clear();
    this.queue = [];
    this.seen.clear();
  }
}

module.exports = { CommentaryQueue };
