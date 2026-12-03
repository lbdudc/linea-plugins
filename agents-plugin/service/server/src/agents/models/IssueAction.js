import mongoose from 'mongoose';

/**
 * What a person did on an issue from the Agents pages (approve, reject, evolve, comment, close), and the labels it left, so the issue's
 * panel can tell it among the comments and the agents' work. What people do on the git host itself is on the git host: LINEA does not
 * pass label changes on.
 */
const issueActionSchema = new mongoose.Schema(
  {
    kind: { type: String, enum: ['line', 'product'], required: true },
    placeId: { type: String, required: true },
    number: { type: Number, required: true },
    action: { type: String, required: true },
    by: { type: String },
    byName: { type: String },
    labelsAdded: { type: [String], default: [] },
    labelsRemoved: { type: [String], default: [] },
    closed: { type: Boolean, default: false },
  },
  { timestamps: true }
);
issueActionSchema.index({ kind: 1, placeId: 1, number: 1, createdAt: 1 });

const IssueAction = mongoose.model('IssueAction', issueActionSchema);
export default IssueAction;
