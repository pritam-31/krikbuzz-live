/**
 * Chat Model - Module 8.
 *
 * Only messages that passed local + LLM moderation are persisted. The
 * moderationStatus records which path accepted the message:
 *   - 'ok'       : an LLM provider explicitly allowed it
 *   - 'fallback' : provider was unavailable; local rules allowed it
 *
 * Index (matchId, createdAt) supports paginated history reads.
 */
const mongoose = require('mongoose');
const { Schema, model } = mongoose;

const chatSchema = new Schema(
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
    },
    text: {
      type: String,
      required: [true, 'text is required'],
      trim: true,
      maxlength: [280, 'Message must be at most 280 characters'],
    },
    moderationStatus: {
      type: String,
      enum: ['ok', 'fallback'],
      required: true,
      default: 'fallback',
    },
    createdAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    versionKey: false,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

chatSchema.index({ matchId: 1, createdAt: 1 }, { name: 'chat_match_created' });

/** Public shape used by REST + WebSocket. Never exposes internals. */
chatSchema.statics.toPublic = function toPublic(doc) {
  const user = doc.userId;
  const populated = user && typeof user === 'object' && user.name ? user : null;
  const userId = populated ? populated._id : user;
  return {
    id: String(doc._id),
    userId: String(userId),
    username: populated ? populated.name : 'Fan',
    text: doc.text,
    moderationStatus: doc.moderationStatus,
    createdAt: doc.createdAt instanceof Date
      ? doc.createdAt.toISOString()
      : new Date(doc.createdAt).toISOString(),
  };
};

/**
 * Latest messages first from MongoDB, reversed into chronological order for
 * rendering. page=1 is the newest page.
 */
chatSchema.statics.getMatchPage = async function getMatchPage(matchId, page = 1, limit = 50) {
  const pageNum = Math.max(Number(page) || 1, 1);
  const pageLimit = Math.min(Math.max(Number(limit) || 50, 1), 100);

  const [total, docs] = await Promise.all([
    this.countDocuments({ matchId }),
    this.find({ matchId })
      .sort({ createdAt: -1, _id: -1 })
      .skip((pageNum - 1) * pageLimit)
      .limit(pageLimit)
      .populate('userId', 'name role')
      .lean(),
  ]);

  const messages = docs
    .slice()
    .reverse()
    .map((doc) => this.toPublic(doc));

  return {
    messages,
    page: pageNum,
    limit: pageLimit,
    total,
    hasMore: pageNum * pageLimit < total,
  };
};

module.exports = model('Chat', chatSchema);
