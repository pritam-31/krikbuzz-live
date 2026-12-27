/**
 * Prediction Model - Module 7
 *
 * One prediction per (user, match, cycle, innings, over).
 * Status flow:
 *   pending --[first ball of the over persisted]--> locked
 *   locked  --[over completed]---------------------> scored (points 0/3/10)
 *   pending|locked --[over never completed]-------> void (points 0)
 *
 * Points can only be written by the server scoring job. There is no client
 * route that can modify them.
 */
const mongoose = require('mongoose');
const { Schema, model, Types } = mongoose;

const predictionSchema = new Schema(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'userId is required'],
      index: true,
    },
    matchId: {
      type: String,
      required: [true, 'matchId is required'],
      index: true,
    },
    cycle: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
    },
    innings: {
      type: Number,
      required: true,
      default: 1,
      min: 1,
      max: 2,
    },
    over: {
      type: Number,
      required: true,
      min: 1,
    },
    bucket: {
      type: String,
      required: [true, 'bucket is required'],
      enum: ['0-5', '6-10', '11+'],
    },
    status: {
      type: String,
      enum: ['pending', 'locked', 'scored', 'void'],
      default: 'pending',
      index: true,
    },
    points: {
      type: Number,
      default: 0,
      min: 0,
    },
    actualRuns: {
      type: Number,
      default: 0,
    },
    actualBucket: {
      type: String,
      enum: ['0-5', '6-10', '11+'],
      default: null,
    },
    correct: {
      type: Boolean,
      default: false,
    },
    lockedAt: { type: Date, default: null },
    lockedBallSeq: { type: Number, default: null },
    scoredAt: { type: Date, default: null },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

// One prediction per user per over per cycle. This is the DB-level guard
// against simultaneous double-submits.
predictionSchema.index(
  { userId: 1, matchId: 1, cycle: 1, innings: 1, over: 1 },
  { unique: true, name: 'uniq_user_match_cycle_innings_over' }
);

// Scoring / void queries.
predictionSchema.index({ matchId: 1, cycle: 1, innings: 1, over: 1, status: 1 });
predictionSchema.index({ matchId: 1, status: 1, userId: 1 });

// Useful virtual for the client.
predictionSchema.virtual('isPending').get(function () {
  return this.status === 'pending';
});

module.exports = model('Prediction', predictionSchema);
module.exports.Types = Types;
