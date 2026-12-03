/**
 * The words the agents write on the git host, in the language a line chose for them (its settings' `language`: en, es, gl). What
 * they write is the repository's, read by the whole team, so it is one language per line, not each reader's. The labels stay as they
 * are in every language: they are what the agents read (the pages show them translated).
 *
 * `writeIn(lang)` is what the model is told, so that what it writes (plans, summaries, explanations) is in that language too.
 */

export const LANGUAGES = ['en', 'es', 'gl'];
const NAMES = { en: 'English', es: 'Spanish', gl: 'Galician' };

/** What the model is told about the language of what it writes for people ('' for English, which needs no word). */
export const writeIn = (lang) => (lang && lang !== 'en' && NAMES[lang]
  ? `\n\nWrite everything you produce for people (titles, summaries, plans, steps, explanations, risks, questions, suggestions) in ${NAMES[lang]}. Keep code, file paths, identifiers, labels and feature names exactly as they are.`
  : '');

const code = (s) => `\`${s}\``;

const WORDS = {
  en: {
    agentName: { harvester: 'Harvester', 'product-updater': 'Product updater', 'spl-evolver': 'SPL evolver', 'product-evolver': 'Product evolver' },
    // evolvers
    plan: 'Plan', steps: 'Steps', featureModel: 'Feature model', products: 'Products', risks: 'Risks', questions: 'Questions for you',
    forTheLine: '### For the line\nThis change could serve the whole line: once it is merged, the **Harvester** will look at it.',
    planWhatToDo: (approved) => `**What to do:** add the label ${code(approved)} to have it done (a merge request will follow), or answer here with what to change and the plan will be redone.`,
    mrReady: (link) => `The change is ready for review: ${link}. It closes this issue when merged.`,
    mrReadyLine: ' Once merged, the **Product updater** takes it to the products.',
    mrWrittenBy: (agent, n) => `Written by the ${agent} through LINEA, from the plan approved in #${n}. Review it before merging.`,
    suggests: (agent, onLine) => `The **${agent}** suggests this after reviewing ${onLine ? 'the line' : 'the product'}.`,
    why: 'Why', effort: 'Effort', efforts: { small: 'small', medium: 'medium', large: 'large' },
    suggestionWhatToDo: (request) => `**What to do:** add the label ${code(request)} to have it planned, or close this issue if it is not worth it.`,
    // harvester
    verdict: { feature: 'a feature other products could select', improvement: 'an improvement every product of the line should get' },
    harvestFound: (product, verdict) => `The **Harvester** found a change in the product **${product}** that looks like ${verdict}.`,
    source: 'Source', by: 'by', proposedFeature: 'Proposed feature', under: 'under',
    whatItDoes: 'What it does', whyTheLine: 'Why the line should take it', filesThatCarry: 'Files that carry it',
    harvestWhatToDo: (accepted) => `**What to do:** add the label ${code(accepted)} to bring it into the line (the SPL evolver will plan it), or close this issue if the line should not take it. Comments here are read by the agents.`,
    harvestOpened: (confidence) => `Opened by the Harvester through LINEA · confidence ${confidence}%`,
    harvestMrComment: (line, link) => `The **Harvester** thinks this change could be useful to the whole line **${line}**, and opened ${link} there for the line's team to decide.`,
    // product updater
    stage: {
      generating: 'the newly generated code could not merge into `bigbang` (someone changed `bigbang` by hand, or a previous update left it dirty)',
      update: '`bigbang` could not merge into `main` (the product\'s own changes on `main` clash with the line\'s)',
    },
    conflictsWith: (why) => `Updating it to the line's new version gave **conflicts**: ${why}.`,
    clashFallback: 'the generated code clashes with the product\'s',
    failedWith: (why) => `Updating it to the line's new version **failed**: ${why}.`,
    seeLog: 'see the generation log in LINEA',
    brokenTitle: (change, product) => `Update to the line's "${change}" broke ${product}`,
    brokenIntro: (line) => `The **Product updater** took a change of the line **${line}** to this product, and it broke.`,
    lineChange: 'Line change',
    workingOnFix: 'The agent is working out a fix; it will post it here.',
    fixByHand: 'Look at the failure, fix what is needed and generate the product again from LINEA.',
    updaterOpened: 'Opened by the Product updater through LINEA.',
    proposedFix: 'Proposed fix', aResolution: 'A resolution of the conflicts.', filesItChanges: 'Files it changes',
    fixWhatToDo: (approved, rejected) => `**What to do:** add the label ${code(approved)} to apply it, answer here with what to change, or add ${code(rejected)} (or close the issue) to drop it. The full diff is in LINEA, under Agents → Product updater.`,
    needsPerson: 'The conflicts need a person', couldNot: 'The agent could not resolve them on its own. This is how to do it:',
    mrWithConflicts: 'The merge request with the conflicts',
    adviceWhatToDo: (approved, rejected) => `**What to do:** add the label ${code(approved)} to post this plan on that merge request too, or resolve it there by hand and close this issue. ${code(rejected)} drops it.`,
    advicePosted: 'The plan is on the merge request with the conflicts. Resolve them there, then close this issue.',
    fixed: 'The fix was applied. Generate the product again from LINEA if anything still needs it.',
    lineMr: (clean, broken) => `The **Product updater** took this change to the products: ${clean} updated cleanly, ${broken} broke.`,
    conflicts: 'conflicts', failed: 'failed',
    // the bell
    waiting: {
      harvest: (product) => `A change of ${product} the line could take`,
      plan: 'A plan to approve', suggestion: 'A suggestion to take or dismiss',
      fix: 'A fix to apply', advice: 'A plan to resolve the conflicts', byHand: 'Conflicts to resolve on the merge request',
    },
  },

  es: {
    agentName: { harvester: 'Harvester', 'product-updater': 'Product updater', 'spl-evolver': 'SPL evolver', 'product-evolver': 'Product evolver' },
    plan: 'Plan', steps: 'Pasos', featureModel: 'Modelo de características', products: 'Productos', risks: 'Riesgos', questions: 'Preguntas para ti',
    forTheLine: '### Para la línea\nEste cambio podría servir a toda la línea: cuando se integre, el **Harvester** lo revisará.',
    planWhatToDo: (approved) => `**Qué hacer:** añade la etiqueta ${code(approved)} para que se haga (llegará una merge request), o responde aquí con lo que hay que cambiar y el plan se rehará.`,
    mrReady: (link) => `El cambio está listo para revisar: ${link}. Cierra esta issue al integrarse.`,
    mrReadyLine: ' Una vez integrado, el **Product updater** lo lleva a los productos.',
    mrWrittenBy: (agent, n) => `Escrito por el ${agent} a través de LINEA, a partir del plan aprobado en #${n}. Revísalo antes de integrarlo.`,
    suggests: (agent, onLine) => `El **${agent}** sugiere esto tras revisar ${onLine ? 'la línea' : 'el producto'}.`,
    why: 'Por qué', effort: 'Esfuerzo', efforts: { small: 'pequeño', medium: 'mediano', large: 'grande' },
    suggestionWhatToDo: (request) => `**Qué hacer:** añade la etiqueta ${code(request)} para que se planifique, o cierra esta issue si no merece la pena.`,
    verdict: { feature: 'una característica que otros productos podrían elegir', improvement: 'una mejora que deberían recibir todos los productos de la línea' },
    harvestFound: (product, verdict) => `El **Harvester** encontró un cambio en el producto **${product}** que parece ${verdict}.`,
    source: 'Origen', by: 'por', proposedFeature: 'Característica propuesta', under: 'bajo',
    whatItDoes: 'Qué hace', whyTheLine: 'Por qué debería incorporarlo la línea', filesThatCarry: 'Ficheros que lo contienen',
    harvestWhatToDo: (accepted) => `**Qué hacer:** añade la etiqueta ${code(accepted)} para incorporarlo a la línea (el SPL evolver lo planificará), o cierra esta issue si la línea no debe incorporarlo. Los agentes leen los comentarios de aquí.`,
    harvestOpened: (confidence) => `Abierta por el Harvester a través de LINEA · confianza ${confidence}%`,
    harvestMrComment: (line, link) => `El **Harvester** cree que este cambio podría ser útil para toda la línea **${line}**, y abrió ${link} allí para que decida el equipo de la línea.`,
    stage: {
      generating: 'el código recién generado no pudo integrarse en `bigbang` (alguien cambió `bigbang` a mano, o una actualización anterior lo dejó a medias)',
      update: '`bigbang` no pudo integrarse en `main` (los cambios propios del producto en `main` chocan con los de la línea)',
    },
    conflictsWith: (why) => `Al actualizarlo a la nueva versión de la línea hubo **conflictos**: ${why}.`,
    clashFallback: 'el código generado choca con el del producto',
    failedWith: (why) => `Al actualizarlo a la nueva versión de la línea **falló**: ${why}.`,
    seeLog: 'mira el registro de la generación en LINEA',
    brokenTitle: (change, product) => `La actualización a "${change}" de la línea rompió ${product}`,
    brokenIntro: (line) => `El **Product updater** llevó un cambio de la línea **${line}** a este producto, y se rompió.`,
    lineChange: 'Cambio de la línea',
    workingOnFix: 'El agente está preparando un arreglo; lo publicará aquí.',
    fixByHand: 'Revisa el fallo, arregla lo necesario y vuelve a generar el producto desde LINEA.',
    updaterOpened: 'Abierta por el Product updater a través de LINEA.',
    proposedFix: 'Arreglo propuesto', aResolution: 'Una resolución de los conflictos.', filesItChanges: 'Ficheros que cambia',
    fixWhatToDo: (approved, rejected) => `**Qué hacer:** añade la etiqueta ${code(approved)} para aplicarlo, responde aquí con lo que hay que cambiar, o añade ${code(rejected)} (o cierra la issue) para descartarlo. El diff completo está en LINEA, en Agentes → Product updater.`,
    needsPerson: 'Los conflictos necesitan a una persona', couldNot: 'El agente no pudo resolverlos por sí solo. Así se hace:',
    mrWithConflicts: 'La merge request con los conflictos',
    adviceWhatToDo: (approved, rejected) => `**Qué hacer:** añade la etiqueta ${code(approved)} para publicar también este plan en esa merge request, o resuélvelo allí a mano y cierra esta issue. ${code(rejected)} lo descarta.`,
    advicePosted: 'El plan está en la merge request con los conflictos. Resuélvelos allí y luego cierra esta issue.',
    fixed: 'Se aplicó el arreglo. Vuelve a generar el producto desde LINEA si aún hace falta algo.',
    lineMr: (clean, broken) => `El **Product updater** llevó este cambio a los productos: ${clean} se actualizaron sin problemas, ${broken} se rompieron.`,
    conflicts: 'conflictos', failed: 'falló',
    waiting: {
      harvest: (product) => `Un cambio de ${product} que la línea podría incorporar`,
      plan: 'Un plan que aprobar', suggestion: 'Una sugerencia que coger o descartar',
      fix: 'Un arreglo que aplicar', advice: 'Un plan para resolver los conflictos', byHand: 'Conflictos que resolver en la merge request',
    },
  },

  gl: {
    agentName: { harvester: 'Harvester', 'product-updater': 'Product updater', 'spl-evolver': 'SPL evolver', 'product-evolver': 'Product evolver' },
    plan: 'Plan', steps: 'Pasos', featureModel: 'Modelo de características', products: 'Produtos', risks: 'Riscos', questions: 'Preguntas para ti',
    forTheLine: '### Para a liña\nEste cambio podería servir a toda a liña: cando se integre, o **Harvester** revisarao.',
    planWhatToDo: (approved) => `**Que facer:** engade a etiqueta ${code(approved)} para que se faga (chegará unha merge request), ou responde aquí co que hai que cambiar e o plan refarase.`,
    mrReady: (link) => `O cambio está listo para revisar: ${link}. Pecha esta issue ao integrarse.`,
    mrReadyLine: ' Unha vez integrado, o **Product updater** lévao aos produtos.',
    mrWrittenBy: (agent, n) => `Escrito polo ${agent} a través de LINEA, a partir do plan aprobado en #${n}. Revísao antes de integralo.`,
    suggests: (agent, onLine) => `O **${agent}** suxire isto tras revisar ${onLine ? 'a liña' : 'o produto'}.`,
    why: 'Por que', effort: 'Esforzo', efforts: { small: 'pequeno', medium: 'mediano', large: 'grande' },
    suggestionWhatToDo: (request) => `**Que facer:** engade a etiqueta ${code(request)} para que se planifique, ou pecha esta issue se non paga a pena.`,
    verdict: { feature: 'unha característica que outros produtos poderían escoller', improvement: 'unha mellora que deberían recibir todos os produtos da liña' },
    harvestFound: (product, verdict) => `O **Harvester** atopou un cambio no produto **${product}** que semella ${verdict}.`,
    source: 'Orixe', by: 'por', proposedFeature: 'Característica proposta', under: 'baixo',
    whatItDoes: 'Que fai', whyTheLine: 'Por que debería incorporalo a liña', filesThatCarry: 'Ficheiros que o conteñen',
    harvestWhatToDo: (accepted) => `**Que facer:** engade a etiqueta ${code(accepted)} para incorporalo á liña (o SPL evolver planificarao), ou pecha esta issue se a liña non debe incorporalo. Os axentes len os comentarios de aquí.`,
    harvestOpened: (confidence) => `Aberta polo Harvester a través de LINEA · confianza ${confidence}%`,
    harvestMrComment: (line, link) => `O **Harvester** cre que este cambio podería ser útil para toda a liña **${line}**, e abriu ${link} alí para que decida o equipo da liña.`,
    stage: {
      generating: 'o código acabado de xerar non puido integrarse en `bigbang` (alguén cambiou `bigbang` a man, ou unha actualización anterior deixouno a medias)',
      update: '`bigbang` non puido integrarse en `main` (os cambios propios do produto en `main` chocan cos da liña)',
    },
    conflictsWith: (why) => `Ao actualizalo á nova versión da liña houbo **conflitos**: ${why}.`,
    clashFallback: 'o código xerado choca co do produto',
    failedWith: (why) => `Ao actualizalo á nova versión da liña **fallou**: ${why}.`,
    seeLog: 'mira o rexistro da xeración en LINEA',
    brokenTitle: (change, product) => `A actualización a "${change}" da liña rompeu ${product}`,
    brokenIntro: (line) => `O **Product updater** levou un cambio da liña **${line}** a este produto, e rompeu.`,
    lineChange: 'Cambio da liña',
    workingOnFix: 'O axente está a preparar un arranxo; publicarao aquí.',
    fixByHand: 'Revisa o fallo, arranxa o necesario e volve xerar o produto dende LINEA.',
    updaterOpened: 'Aberta polo Product updater a través de LINEA.',
    proposedFix: 'Arranxo proposto', aResolution: 'Unha resolución dos conflitos.', filesItChanges: 'Ficheiros que cambia',
    fixWhatToDo: (approved, rejected) => `**Que facer:** engade a etiqueta ${code(approved)} para aplicalo, responde aquí co que hai que cambiar, ou engade ${code(rejected)} (ou pecha a issue) para descartalo. O diff completo está en LINEA, en Axentes → Product updater.`,
    needsPerson: 'Os conflitos precisan dunha persoa', couldNot: 'O axente non puido resolvelos el só. Así se fai:',
    mrWithConflicts: 'A merge request cos conflitos',
    adviceWhatToDo: (approved, rejected) => `**Que facer:** engade a etiqueta ${code(approved)} para publicar tamén este plan nesa merge request, ou resólveo alí a man e pecha esta issue. ${code(rejected)} descártao.`,
    advicePosted: 'O plan está na merge request cos conflitos. Resólveos alí e despois pecha esta issue.',
    fixed: 'Aplicouse o arranxo. Volve xerar o produto dende LINEA se aínda fai falta algo.',
    lineMr: (clean, broken) => `O **Product updater** levou este cambio aos produtos: ${clean} actualizáronse sen problemas, ${broken} romperon.`,
    conflicts: 'conflitos', failed: 'fallou',
    waiting: {
      harvest: (product) => `Un cambio de ${product} que a liña podería incorporar`,
      plan: 'Un plan que aprobar', suggestion: 'Unha suxestión que coller ou descartar',
      fix: 'Un arranxo que aplicar', advice: 'Un plan para resolver os conflitos', byHand: 'Conflitos que resolver na merge request',
    },
  },
};

/** The words of a language (English for one it does not know). */
export const wordsFor = (lang) => WORDS[lang] ?? WORDS.en;
