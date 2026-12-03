import mongoose from 'mongoose';

/**
 * A profile: how the agents of a group of lines work, and what those lines may not do. An admin makes them; each line follows one
 * (LineSettings.profileId; none: the default one) in everything it has not set itself. One profile is the default (`isDefault`),
 * made on first use, so that every line has one.
 *
 * - `settings`: what a line's settings hold (models/LineSettings.js), for the lines that leave it unset: language, model, budget,
 *   when the agents look, which issues the evolvers take, the review.
 * - `instructions`: what every agent of its lines is told (`all`), and each agent (by id), before what a line and a product add.
 * - `rules`: what its lines may not do: `allowedModels` (ids of core/models.js; none: any), and `maxMonthlyTokens`, a ceiling on a
 *   line's monthly budget (0: none).
 */
const agentProfileSchema = new mongoose.Schema(
  {
    name: { type: String, required: true },
    description: { type: String, default: '' },
    isDefault: { type: Boolean, default: false },
    settings: { type: mongoose.Schema.Types.Mixed, default: {} },
    instructions: { type: mongoose.Schema.Types.Mixed, default: {} },
    rules: {
      allowedModels: { type: [String], default: [] },
      maxMonthlyTokens: { type: Number, default: 0 },
    },
    changedBy: { type: String },
    changedAt: { type: Date },
  },
  { timestamps: true, minimize: false }
);

const AgentProfile = mongoose.model('AgentProfile', agentProfileSchema);
export default AgentProfile;
