/**
 * Match Model - the single authoritative match state.
 *
 * Invariants:
 *   - `latestSeq` is globally increasing and NEVER resets, including across
 *     match cycles (a new cycle only resets innings/over/ball/scores).
 *   - All writes go through findOneAndUpdate with atomic operators ($inc/$set)
 *     in the simulator service. Nothing trusts client-submitted scores.
 */
const mongoose = require('mongoose');
const { Schema, model } = mongoose;

const matchSchema = new Schema(
  {
    matchId: {
      type: String,
      required: true,
      default: 'demo',
      unique: true,
      index: true,
    },
    team1Name: { type: String, default: 'India' },
    team2Name: { type: String, default: 'Australia' },
    team1Squad: {
      type: [String],
      default: ['BAT-1', 'BAT-2', 'BAT-3', 'BAT-4', 'BAT-5', 'BAT-6', 'BAT-7', 'BAT-8', 'BAT-9', 'BAT-10', 'BAT-11'],
    },
    team2Squad: {
      type: [String],
      default: ['BOWL-1', 'BOWL-2', 'BOWL-3', 'BOWL-4', 'BOWL-5', 'BOWL-6', 'BOWL-7', 'BOWL-8', 'BOWL-9', 'BOWL-10', 'BOWL-11'],
    },

    status: {
      type: String,
      enum: ['live', 'break', 'completed'],
      default: 'live',
    },
    cycle: { type: Number, default: 0, min: 0 },
    innings: { type: Number, default: 1, min: 1, max: 2 },

    /** Current over number within the innings (1-based). */
    over: { type: Number, default: 1, min: 1 },
    /** Legal-ball position within the current over (1-6). */
    ball: { type: Number, default: 1, min: 1, max: 6 },
    /** Legal balls already bowled in the current over (0-6). */
    legalBalls: { type: Number, default: 0, min: 0, max: 6 },
    /** Runs in the current over INCLUDING extras. Reset at over end. */
    overRuns: { type: Number, default: 0, min: 0 },

    runs: { type: Number, default: 0, min: 0 },
    wickets: { type: Number, default: 0, min: 0 },
    target: { type: Number, default: null },

    strikerId: { type: String, default: 'BAT-1' },
    nonStrikerId: { type: String, default: 'BAT-2' },
    bowlerId: { type: String, default: 'BOWL-1' },

    /** Globally increasing ball sequence. Never reset. */
    latestSeq: { type: Number, default: 0, min: 0 },

    /** Single-owner lease (in-process + DB backed) and break scheduling. */
    lockedUntil: { type: Date, default: null },
    breakUntil: { type: Date, default: null },

    createdAt: { type: Date, default: Date.now },
    updatedAt: { type: Date, default: Date.now },
  },
  { timestamps: true, toJSON: { virtuals: true }, toObject: { virtuals: true } }
);

matchSchema.index({ matchId: 1, innings: 1, over: 1 });

/** Public projection used by the HTTP API. */
matchSchema.methods.toScore = function () {
  const overs = `${this.over - 1}.${this.legalBalls}`;
  const requiredRate =
    this.innings === 2 && this.target
      ? ((this.target - this.runs) / Math.max((50 - (this.over - 1) - this.legalBalls / 6), 0.01)).toFixed(2)
      : null;
  const runRate = this.over > 1 || this.legalBalls > 0
    ? (this.runs / Math.max((this.over - 1) + this.legalBalls / 6, 0.01)).toFixed(2)
    : '0.00';

  return {
    matchId: this.matchId,
    status: this.status,
    cycle: this.cycle,
    innings: this.innings,
    over: this.over,
    ball: this.ball,
    legalBalls: this.legalBalls,
    overs,
    runs: this.runs,
    wickets: this.wickets,
    target: this.target,
    runRate,
    requiredRate,
    strikerId: this.strikerId,
    nonStrikerId: this.nonStrikerId,
    bowlerId: this.bowlerId,
    latestSeq: this.latestSeq,
    team1Name: this.team1Name,
    team2Name: this.team2Name,
  };
};

module.exports = model('Match', matchSchema);
