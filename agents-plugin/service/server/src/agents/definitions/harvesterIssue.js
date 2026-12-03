import { wordsFor } from './words.js';

/**
 * What the Harvester writes on the git host: the issue it opens on the line, and the note it leaves on the product's merge request.
 * The issue is where a person decides: they accept it with a label (the line's evolver picks it up from there) or close it. The words
 * are in the line's language (`lang`, words.js); the labels are the same in every language.
 */

export const HARVESTER_LABELS = {
  agent: 'agent::harvester',
  proposed: 'harvest::proposed',
  accepted: 'harvest::accepted',
};

/** A line no one reads that says which merge request an issue came from, so the same one never opens two. */
export const harvesterMarker = ({ productId, mrNumber }) => `<!-- linea:harvester product=${productId} mr=${mrNumber} -->`;

const list = (items) => items.map((item) => `- \`${item}\``).join('\n');

export function harvesterIssue({ read, assessment, marker, lang }) {
  const w = wordsFor(lang);
  const mr = read.mergeRequest;
  const feature = assessment.verdict === 'feature' && assessment.featureName
    ? `\n\n**${w.proposedFeature}:** \`${assessment.featureName}\`${assessment.parentFeature ? ` ${w.under} \`${assessment.parentFeature}\`` : ''}`
    : '';
  const files = assessment.files?.length ? `\n\n### ${w.filesThatCarry}\n${list(assessment.files)}` : '';

  const description = `${marker}
${w.harvestFound(read.product.name, w.verdict[assessment.verdict])}

**${w.source}:** [${mr.title} (!${mr.number})](${mr.webUrl})${mr.author ? ` ${w.by} @${mr.author}` : ''}

### ${w.whatItDoes}
${assessment.summary}${feature}

### ${w.whyTheLine}
${assessment.rationale}${files}

---
${w.harvestWhatToDo(HARVESTER_LABELS.accepted)}

<sub>${w.harvestOpened(Math.round((assessment.confidence ?? 0) * 100))}</sub>`;

  return {
    title: assessment.title,
    description,
    labels: [HARVESTER_LABELS.agent, HARVESTER_LABELS.proposed, `harvest::${assessment.verdict}`],
  };
}

export const mergeRequestComment = ({ issue, line, lang }) =>
  wordsFor(lang).harvestMrComment(line.name, `[${issue.title} (#${issue.number})](${issue.webUrl})`);
