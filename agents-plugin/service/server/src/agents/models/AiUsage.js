import mongoose from 'mongoose';

/**
 * What a line's agents spent on the model outside any run: the chat about the line (a chat about one run counts for that run). A
 * line's month (core/usage.js) adds these to its runs'.
 */
const aiUsageSchema = new mongoose.Schema(
  {
    lineId: { type: mongoose.Schema.Types.ObjectId, ref: 'Line', required: true },
    // what it was for: 'chat'
    source: { type: String, required: true },
    // the model that answered (an id of core/models.js)
    model: { type: String },
    cost: { type: Number },
    inputTokens: { type: Number, default: 0 },
    outputTokens: { type: Number, default: 0 },
    cacheReadTokens: { type: Number, default: 0 },
    cacheWriteTokens: { type: Number, default: 0 },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);
aiUsageSchema.index({ lineId: 1, createdAt: 1 });

const AiUsage = mongoose.model('AiUsage', aiUsageSchema);
export default AiUsage;
