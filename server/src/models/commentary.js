/**
 * AI Commentary Model - Module 9.
 *
 * Collection: `aiCommentaries` (explicit name, not the Mongoose default).
 *
 * The compound unique index (matchId, seq) is the hard guarantee that a
 * duplicate commentary job can never create a second document for one ball.
 * `status` is honest about provenance: `ai` for a provider response and
 * `fallback` for the deterministic template used when providers fail.
 * The public API / WS event exposes this as `source`.
 */
const mongoose = require('mongoose');
const { Schema, model } = mongoose;

const commentarySchema = new Schema(
  {
    matchId: { type: String, required: true, index: true },
    /** Ball seq this line describes. Globally increasing per match. */
    seq: { type: Number, required: true },
    text: { type: String, required: true, trim: true, maxlength: 400 },
    status: { type: String, enum: ['ai', 'fallback'], required: true },
    /** `gemini` / `groq` / `openrouter` for AI lines, `template` for fallback. */
    provider: { type: String, default: null },
    /** Structured facts the line was generated from (never broadcast). */
    facts: { type: Schema.Types.Mixed, default: {} },
    createdAt: { type: Date, default: Date.now },
  },
  { collection: 'aiCommentaries', timestamps: true }
);

commentarySchema.index(
  { matchId: 1, seq: 1 },
  { unique: true, name: 'uniq_commentary_match_seq' }
);
commentarySchema.index({ matchId: 1, createdAt: -1 });

/** Public shape for REST history. Deliberately uses `ballSeq`, never `seq`. */
commentarySchema.methods.toPublic = function toPublic() {
  return {
    id: String(this._id),
    matchId: this.matchId,
    ballSeq: this.seq,
    text: this.text,
    source: this.status,
    provider: this.provider || null,
    createdAt: this.createdAt instanceof Date
      ? this.createdAt.toISOString()
      : new Date(this.createdAt || Date.now()).toISOString(),
  };
};

/**
 * History helper: latest `limit` lines in chronological order (oldest first),
 * or everything after `since` when a gap-fill is requested.
 */
commentarySchema.statics.getMatchHistory = async function getMatchHistory(matchId, { limit = 50, since = null } = {}) {
  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
  if (since !== null && since !== undefined && Number.isFinite(Number(since))) {
    const docs = await this.find({ matchId, seq: { $gt: Number(since) } })
      .sort({ seq: 1 })
      .limit(safeLimit)
      .lean();
    return docs;
  }
  const docs = await this.find({ matchId })
    .sort({ seq: -1 })
    .limit(safeLimit)
    .lean();
  return docs.reverse();
};

module.exports = model('AiCommentary', commentarySchema);
