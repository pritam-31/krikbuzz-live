/**
 * Leaderboard aggregation (Module 7).
 *
 * Computed ONLY from `scored` predictions. Points are never taken from the
 * client. Rank is deterministic: points desc, correct desc, total desc, name.
 */
const Prediction = require('../models/prediction.js');

async function getLeaderboard(matchId, { page = 1, limit = 50 } = {}) {
  const pageLimit = Math.min(Math.max(Number(limit) || 50, 1), 100);
  const pageNum = Math.max(Number(page) || 1, 1);
  const skip = (pageNum - 1) * pageLimit;

  const [result] = await Prediction.aggregate([
    { $match: { matchId, status: 'scored' } },
    {
      $group: {
        _id: '$userId',
        points: { $sum: '$points' },
        correctCount: {
          $sum: { $cond: [{ $eq: ['$bucket', '$actualBucket'] }, 1, 0] },
        },
        totalScored: { $sum: 1 },
      },
    },
    {
      $facet: {
        rows: [
          { $sort: { points: -1, correctCount: -1, totalScored: -1 } },
          { $skip: skip },
          { $limit: pageLimit },
          {
            $lookup: {
              from: 'users',
              localField: '_id',
              foreignField: '_id',
              as: 'user',
            },
          },
          { $unwind: { path: '$user', preserveNullAndEmptyArrays: true } },
          {
            $project: {
              _id: 0,
              userId: { $toString: '$_id' },
              name: { $ifNull: ['$user.name', 'Unknown fan'] },
              points: 1,
              correctCount: 1,
              totalScored: 1,
            },
          },
        ],
        meta: [{ $count: 'totalPlayers' }],
      },
    },
  ]);

  const rows = (result && result.rows) || [];
  const totalPlayers = (result && result.meta && result.meta[0] && result.meta[0].totalPlayers) || 0;

  const leaderboard = rows.map((row, idx) => ({
    rank: skip + idx + 1,
    ...row,
  }));

  return {
    leaderboard,
    totalPlayers,
    page: pageNum,
    limit: pageLimit,
    totalPages: Math.ceil(totalPlayers / pageLimit) || 0,
  };
}

module.exports = { getLeaderboard };
