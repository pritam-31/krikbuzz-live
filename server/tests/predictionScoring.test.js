/**
 * Module 7 - pure prediction scoring tests. No MongoDB required.
 */
const {
  BUCKETS,
  SCORE_MATRIX,
  getBucketFromRuns,
  isValidBucket,
  pointsFor,
  isCorrect,
} = require('../src/utils/predictionScoring.js');

describe('Bucket determination', () => {
  test('runs 0..5 -> 0-5', () => {
    for (let r = 0; r <= 5; r += 1) expect(getBucketFromRuns(r)).toBe('0-5');
  });
  test('runs 6..10 -> 6-10', () => {
    for (let r = 6; r <= 10; r += 1) expect(getBucketFromRuns(r)).toBe('6-10');
  });
  test('runs >= 11 -> 11+', () => {
    for (const r of [11, 12, 20, 35]) expect(getBucketFromRuns(r)).toBe('11+');
  });
  test('includes extras: total runs (not just off the bat) decide the bucket', () => {
    expect(getBucketFromRuns(0 + 1)).toBe('0-5'); // a wide => 1 total
    expect(getBucketFromRuns(9 + 2)).toBe('11+'); // 9 off bat + 2 extras
  });
});

describe('Full 3x3 scoring matrix', () => {
  const expected = {
    '0-5': { '0-5': 10, '6-10': 3, '11+': 0 },
    '6-10': { '0-5': 3, '6-10': 10, '11+': 3 },
    '11+': { '0-5': 0, '6-10': 3, '11+': 10 },
  };

  test('all nine predicted/actual combinations score correctly', () => {
    let count = 0;
    for (const predicted of BUCKETS) {
      for (const actual of BUCKETS) {
        expect(pointsFor(predicted, actual)).toBe(expected[predicted][actual]);
        count += 1;
      }
    }
    expect(count).toBe(9);
  });

  test('exact matches always score 10', () => {
    BUCKETS.forEach((b) => expect(pointsFor(b, b)).toBe(10));
  });

  test('adjacent buckets always score 3', () => {
    expect(pointsFor('0-5', '6-10')).toBe(3);
    expect(pointsFor('6-10', '0-5')).toBe(3);
    expect(pointsFor('6-10', '11+')).toBe(3);
    expect(pointsFor('11+', '6-10')).toBe(3);
  });

  test('0-5 vs 11+ scores 0 in both directions', () => {
    expect(pointsFor('0-5', '11+')).toBe(0);
    expect(pointsFor('11+', '0-5')).toBe(0);
  });

  test('unknown buckets score 0, never a crash', () => {
    expect(pointsFor('0-5', 'nonsense')).toBe(0);
    expect(pointsFor('nonsense', '0-5')).toBe(0);
    expect(SCORE_MATRIX['0-5']['6-10']).toBe(3);
  });
});

describe('Input validation helpers', () => {
  test('only the three allowed buckets are valid', () => {
    expect(isValidBucket('0-5')).toBe(true);
    expect(isValidBucket('6-10')).toBe(true);
    expect(isValidBucket('11+')).toBe(true);
    expect(isValidBucket('0-10')).toBe(false);
    expect(isValidBucket(undefined)).toBe(false);
    expect(isValidBucket('')).toBe(false);
  });

  test('correct flag only for exact match', () => {
    expect(isCorrect('0-5', '0-5')).toBe(true);
    expect(isCorrect('0-5', '6-10')).toBe(false);
  });
});
