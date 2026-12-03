/**
 * The stages of an issue in the agents' flow (the service works them out from the labels: issues/issueStage.js), in the order the pages
 * offer them: what to look at first.
 */
export const STAGE_ORDER = ['waiting', 'queued', 'working', 'review', 'done', 'none', 'closed'];
