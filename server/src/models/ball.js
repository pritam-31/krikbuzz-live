/**
 * Ball Model - authoritative ball-by-ball record.
 *
 * Compound unique index (matchId, seq) guarantees no duplicate / skipped
 * sequence numbers even if two writers race.
 */
const mongoose = require('mongoose');
const { Schema, model } = mongoose;

const ballSchema = new Schema(
  {
    matchId: { type: String, required: true, index: true },
    /** Globally increasing, never resets across cycles. */
    seq: { type: Number, required: true },
    cycle: { type: Number, default: 0, index: true },
    innings: { type: Number, required: true, default: 1 },
    over: { type: Number, required: true, default: 1 },
    /** Legal-ball position within the over (1-6). Wides/no-balls do not advance it. */
    ball: { type: Number, required: true, default: 1 },
    /** false for wide / no-ball. */
    legal: { type: Boolean, default: true, index: true },

    /** Runs off the bat. Extras are stored separately. */
    runs: { type: Number, default: 0 },
    extras: { type: Number, default: 0 },
    extrasType: {
      type: String,
      enum: ['wide', 'no-ball', 'bye', 'leg-bye'],
      default: null,
    },
    /** runs + extras for this delivery. */
    totalRuns: { type: Number, default: 0 },

    batsman: { type: String, default: null },
    nonStriker: { type: String, default: null },
    bowler: { type: String, default: null },

    wicket: { type: Boolean, default: false },
    dismissal: {
      type: String,
      enum: ['bowled', 'caught', 'lbw', 'stumped', 'run out'],
      default: null,
    },
    playerOut: { type: String, default: null },
    fielder: { type: String, default: null },

    type: {
      type: String,
      enum: ['dot', '1', '2', '3', 'FOUR', 'SIX', 'WICKET', 'WIDE', 'NO_BALL', 'BYE', 'LEG_BYE'],
      required: true,
    },
    createdAt: { type: Date, default: Date.now },
  },
  { timestamps: true, toJSON: { virtuals: true }, toObject: { virtuals: true } }
);

ballSchema.index({ matchId: 1, seq: 1 }, { unique: true, name: 'uniq_match_seq' });
ballSchema.index({ matchId: 1, innings: 1, over: 1 });

ballSchema.statics.findBallsAfter = function (matchId, sinceSeq, limit = 100) {
  return this.find({ matchId, seq: { $gt: Number(sinceSeq) || 0 } })
    .sort({ seq: 1 })
    .limit(Math.min(Math.max(limit, 1), 500))
    .lean();
};

ballSchema.statics.getMatchBallsPage = function (matchId, sinceSeq, page = 1, limit = 100) {
  const pageLimit = Math.min(Math.max(Number(limit) || 100, 1), 500);
  const pageNum = Math.max(Number(page) || 1, 1);
  return this.find({ matchId, seq: { $gt: Number(sinceSeq) || 0 } })
    .sort({ seq: 1 })
    .skip((pageNum - 1) * pageLimit)
    .limit(pageLimit)
    .lean();
};

module.exports = model('Ball', ballSchema);
