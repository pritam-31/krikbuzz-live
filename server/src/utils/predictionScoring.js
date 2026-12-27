/**
 * Prediction scoring helpers - PURE functions (Module 7).
 *
 * No DB, no timers, no side effects. Safe to unit test in isolation.
 *
 * Scoring rules:
 *   exact bucket            -> 10 points
 *   adjacent bucket         -> 3 points
 *   0-5 vs 11+ (two apart)  -> 0 points
 *
 * Buckets are derived from ALL runs in a completed over, including extras
 * (wide, no-ball, bye, leg-bye).
 */

const BUCKETS = ['0-5', '6-10', '11+'];

// Rows = predicted bucket, columns = actual bucket.
const SCORE_MATRIX = Object.freeze({
  '0-5': Object.freeze({ '0-5': 10, '6-10': 3, '11+': 0 }),
  '6-10': Object.freeze({ '0-5': 3, '6-10': 10, '11+': 3 }),
  '11+': Object.freeze({ '0-5': 0, '6-10': 3, '11+': 10 }),
});

/** Convert a total (including extras) into its bucket. */
function getBucketFromRuns(runs) {
  const n = Number(runs) || 0;
  if (n <= 5) return '0-5';
  if (n <= 10) return '6-10';
  return '11+';
}

/** True when `bucket` is one of the three accepted buckets. */
function isValidBucket(bucket) {
  return BUCKETS.includes(bucket);
}

/** Points awarded for a predicted bucket vs the actual bucket. */
function pointsFor(predictedBucket, actualBucket) {
  const row = SCORE_MATRIX[predictedBucket];
  if (!row) return 0;
  const points = row[actualBucket];
  return Number.isFinite(points) ? points : 0;
}

/** True when the prediction exactly matched the actual bucket. */
function isCorrect(predictedBucket, actualBucket) {
  return predictedBucket === actualBucket;
}

module.exports = {
  BUCKETS,
  SCORE_MATRIX,
  getBucketFromRuns,
  isValidBucket,
  pointsFor,
  isCorrect,
};
