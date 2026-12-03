<script setup>
import Drawer from 'primevue/drawer';
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import { AGENTS, RUN_TYPE } from '../../agentsCatalog.js';
import { relativeAge, tokensLabel } from '../activity/format.js';
import { runStatusLabel, runStatusStyle } from '../activity/runStatus.js';
import MarkdownView from './MarkdownView.vue';
import FileChanges from './FileChanges.vue';
import RunChat from './RunChat.vue';
import RunTimeline from './RunTimeline.vue';
import { costLabel } from './cost.js';
import { evolverDetail, filesOfRun, harvesterDetail, isEvolver, issuesOfRun, resolverProposal, updaterDetail } from './runDetail.js';

/**
 * One piece of an agent's work, in full, in a side panel, with a chat beside it to ask about it:
 * - the Harvester's: what it decided about a product's merge request and why, and that merge request's code;
 * - the Product updater's: how each product took a change of the line, and the issue of each one that broke;
 * - an evolver's: the plan it posted in the issue, or the change it wrote (each file before and after) and its merge request;
 * - the resolver's (for the Product updater): the fix it proposes for a broken product, file by file.
 * And for all of them, the history of the run.
 */
const props = defineProps({
  modelValue: { type: Boolean, default: false },
  run: { type: Object, default: null },
  // product id → name, line id → name (what the run itself may not say)
  productNames: { type: Object, default: () => ({}) },
  lineNames: { type: Object, default: () => ({}) },
});
const emit = defineEmits(['update:modelValue', 'open-issue']);

const { t, te } = useI18n();

const tipo = computed(() => props.run?.agentType ?? null);
const agentKey = computed(() => {
  // the resolver ('sync') works for the Product updater
  const id = tipo.value === 'sync' ? 'product-updater' : Object.entries(RUN_TYPE).find(([, type]) => type === tipo.value)?.[0];
  return AGENTS.find((a) => a.id === id)?.key ?? 'harvester';
});
const esUpdater = computed(() => tipo.value === 'product-updater');
const esEvolver = computed(() => isEvolver(props.run));

const cosecha = computed(() => (props.run && tipo.value === 'harvester' ? harvesterDetail(props.run) : null));
const actualizacion = computed(() => (esUpdater.value ? updaterDetail(props.run) : null));
const evolucion = computed(() => (esEvolver.value ? evolverDetail(props.run) : null));
// the resolver's fix for a broken product: what it says, the files it writes, and what the person decided
const arreglo = computed(() => {
  if (tipo.value !== 'sync') return null;
  // a fix with its file edits, or, when it could not resolve the conflicts on its own, its plan for a person
  const p = resolverProposal(props.run);
  return p ? { markdown: p.body?.markdown ?? '', edits: p.body?.fileEdits ?? [], decision: p.decision ?? null } : null;
});

const producto = computed(() => cosecha.value?.product?.name ?? props.productNames[String(props.run?.scope?.productId)] ?? null);
const linea = computed(() => cosecha.value?.line?.name ?? actualizacion.value?.line?.name ?? props.lineNames[String(props.run?.scope?.lineId)] ?? '—');
const mr = computed(() => cosecha.value?.mergeRequest ?? actualizacion.value?.mergeRequest ?? null);
const issue = computed(() => evolucion.value?.issue ?? null);
// the issues it worked on, each opening in its panel (on top of this one)
const issuesDelRun = computed(() => (props.run ? issuesOfRun(props.run) : []));
const esRevision = computed(() => evolucion.value?.mode === 'review');
const valoracion = computed(() => cosecha.value?.assessment ?? null);
const veredicto = computed(() => {
  const v = cosecha.value?.verdict;
  return v && te(`labels.agents_verdict_${v}`) ? t(`labels.agents_verdict_${v}`) : v;
});

const titulo = computed(() => {
  if (esRevision.value) return `${producto.value ?? linea.value} · ${t('labels.agents_mode_review')}`;
  if (esEvolver.value) return `${producto.value ?? linea.value} · #${issue.value?.number ?? '?'} ${issue.value?.title ?? ''}`;
  const sujeto = esUpdater.value ? linea.value : producto.value ?? '—';
  return mr.value?.number ? `${sujeto} · !${mr.value.number} ${mr.value.title ?? ''}` : sujeto;
});

// ── the files: the merge request's (as the host gives them), the fix, or the ones an evolver wrote (before and after) ──
const cambios = computed(() => filesOfRun(props.run, { modelLabel: t('labels.agents_feature_model') }));
const ficheros = computed(() => cambios.value.files);
const totalFicheros = computed(() => cambios.value.total);

// ── the tabs: what this agent has to show, then its history ──
const pestanas = computed(() => {
  const list = [];
  if (valoracion.value) list.push({ id: 'decision', icono: 'pi pi-lightbulb', clave: 'agents_tab_decision' });
  if (actualizacion.value?.results.length) list.push({ id: 'products', icono: 'pi pi-box', clave: 'agents_tab_products', n: actualizacion.value.results.length });
  if (evolucion.value?.plan) list.push({ id: 'plan', icono: 'pi pi-list-check', clave: 'agents_tab_plan' });
  if (evolucion.value?.mode === 'implement' && evolucion.value.summary) list.push({ id: 'summary', icono: 'pi pi-lightbulb', clave: 'agents_tab_summary' });
  if (arreglo.value?.markdown) list.push({ id: 'fix', icono: 'pi pi-wrench', clave: 'agents_tab_fix' });
  if (ficheros.value.length) list.push({ id: 'changes', icono: 'pi pi-file-edit', clave: 'agents_tab_changes', n: totalFicheros.value });
  list.push({ id: 'history', icono: 'pi pi-history', clave: 'agents_tab_history' });
  return list;
});
const pestana = ref('history');
watch(() => props.run?._id, () => {
  pestana.value = pestanas.value[0]?.id ?? 'history';
}, { immediate: true });

const RESULTADO = { clean: 'agents_product_clean', conflicts: 'agents_product_conflicts', failed: 'agents_product_failed' };
const issueDe = (productId) => actualizacion.value?.broken.find((b) => b.productId === productId)?.issue ?? null;

const sugerencias = computed(() => {
  if (esEvolver.value) return [t('labels.agents_chat_suggest_plan'), t('labels.agents_chat_suggest_risk')];
  if (esUpdater.value) return [t('labels.agents_chat_suggest_broke'), t('labels.agents_chat_suggest_risk')];
  return [t('labels.agents_chat_suggest_why'), t('labels.agents_chat_suggest_line'), t('labels.agents_chat_suggest_risk')];
});
</script>

<template>
  <Drawer :visible="modelValue" position="right" class="agd" @update:visible="emit('update:modelValue', $event)">
    <template #header>
      <div v-if="run" class="agd__cab">
        <div class="agd__titulo">{{ titulo }}</div>
        <span class="agd__estado" :style="{ color: runStatusStyle(run).fg }">
          <span class="agd__punto" :style="{ background: runStatusStyle(run).dot }" aria-hidden="true"></span>
          {{ runStatusLabel(run) }}
        </span>
      </div>
    </template>

    <template v-if="run">
      <dl class="agd__datos">
        <div class="dato"><dt>{{ t('labels.agents_col_agent') }}</dt><dd>{{ t(`labels.agent_${agentKey}_name`) }}</dd></div>
        <div class="dato"><dt>{{ t('labels.agents_col_line') }}</dt><dd>{{ linea }}</dd></div>
        <div v-if="producto && !esUpdater" class="dato"><dt>{{ t('labels.agents_col_product') }}</dt><dd>{{ producto }}</dd></div>
        <div v-if="mr?.webUrl" class="dato">
          <dt>{{ t('labels.agents_merge_request') }}</dt>
          <dd><a :href="mr.webUrl" target="_blank" rel="noopener">!{{ mr.number }} <i class="pi pi-external-link" aria-hidden="true"></i></a><template v-if="mr.author"> · {{ mr.author }}</template></dd>
        </div>
        <div v-if="issuesDelRun.length" class="dato">
          <dt>{{ issuesDelRun.length > 1 ? t('labels.agents_issues_of_run') : t('labels.agents_issue') }}</dt>
          <dd class="agd__issues">
            <button v-for="i in issuesDelRun" :key="`${i.kind}:${i.id}#${i.number}`" type="button" class="agd__abrir" :title="i.title" @click="emit('open-issue', i)">
              #{{ i.number }}<template v-if="i.kind === 'product' && issuesDelRun.length > 1"> · {{ productNames[i.id] ?? '' }}</template>
            </button>
          </dd>
        </div>
        <div v-if="evolucion" class="dato"><dt>{{ t('labels.agents_doing') }}</dt><dd>{{ t(`labels.agents_mode_${evolucion.mode ?? 'plan'}`) }}</dd></div>
        <div v-if="veredicto" class="dato"><dt>{{ t('labels.agents_verdict') }}</dt><dd>{{ veredicto }}<template v-if="valoracion?.confidence != null"> · {{ Math.round(valoracion.confidence * 100) }}%</template></dd></div>
        <div class="dato"><dt>{{ t('labels.agents_col_started') }}</dt><dd :title="run.createdAt">{{ relativeAge(run.createdAt) }}</dd></div>
        <div v-if="run.usage?.calls" class="dato">
          <dt>{{ t('labels.agents_usage') }}</dt>
          <dd :title="t('labels.agents_usage_detail', { calls: run.usage.calls, cacheRead: tokensLabel(run.usage.cacheReadTokens), cacheWrite: tokensLabel(run.usage.cacheWriteTokens) })">
            {{ t('labels.agents_usage_value', { input: tokensLabel(run.usage.inputTokens + run.usage.cacheWriteTokens), output: tokensLabel(run.usage.outputTokens) }) }}<template v-if="costLabel(run.usage.cost)"> · {{ costLabel(run.usage.cost) }}</template>
          </dd>
        </div>
        <div v-if="run.models?.length" class="dato">
          <dt>{{ t('labels.agents_run_models') }}</dt>
          <dd>{{ run.models.join(', ') }}</dd>
        </div>
      </dl>

      <!-- what it led to, on the git host -->
      <a v-if="cosecha?.issue" :href="cosecha.issue.webUrl" target="_blank" rel="noopener" class="agd__enlace">
        <i class="pi pi-flag" aria-hidden="true"></i>
        <span>{{ t('labels.agents_issue_opened', { line: linea }) }} <strong>#{{ cosecha.issue.number }} {{ cosecha.issue.title }}</strong></span>
        <i class="pi pi-external-link agd__fuera" aria-hidden="true"></i>
      </a>
      <a v-else-if="evolucion?.mergeRequest" :href="evolucion.mergeRequest.webUrl" target="_blank" rel="noopener" class="agd__enlace">
        <i class="pi pi-code" aria-hidden="true"></i>
        <span>{{ t('labels.agents_mr_opened') }} <strong>!{{ evolucion.mergeRequest.number }} {{ evolucion.mergeRequest.title }}</strong></span>
        <i class="pi pi-external-link agd__fuera" aria-hidden="true"></i>
      </a>
      <a v-else-if="evolucion?.plan && issue?.webUrl" :href="issue.webUrl" target="_blank" rel="noopener" class="agd__enlace">
        <i class="pi pi-comment" aria-hidden="true"></i>
        <span>{{ t('labels.agents_plan_posted') }} <strong>#{{ issue.number }} {{ issue.title }}</strong></span>
        <i class="pi pi-external-link agd__fuera" aria-hidden="true"></i>
      </a>
      <p v-if="run.error" class="agd__error"><i class="pi pi-exclamation-triangle" aria-hidden="true"></i> {{ run.error }}</p>

      <div class="agd__cuerpo">
        <div class="agd__principal">
          <div class="agd__pestanas" role="tablist">
            <button
              v-for="p in pestanas"
              :key="p.id"
              type="button"
              role="tab"
              class="pestana"
              :class="{ 'pestana--activa': pestana === p.id }"
              :aria-selected="pestana === p.id"
              @click="pestana = p.id"
            >
              <i :class="p.icono" aria-hidden="true"></i> {{ t(`labels.${p.clave}`) }}
              <span v-if="p.n" class="pestana__n">{{ p.n }}</span>
            </button>
          </div>

          <!-- the Harvester: what it decided, and why -->
          <section v-if="pestana === 'decision' && valoracion" class="decision">
            <h3 class="decision__titulo">{{ valoracion.title }}</h3>
            <p v-if="!cosecha.issue && run.status === 'done'" class="decision__nota">{{ t('labels.agents_no_issue_because') }}</p>
            <h4 class="rotulo">{{ t('labels.agents_what_it_does') }}</h4>
            <MarkdownView :text="valoracion.summary ?? ''" />
            <h4 class="rotulo">{{ t('labels.agents_why') }}</h4>
            <MarkdownView :text="valoracion.rationale ?? ''" />
            <template v-if="valoracion.featureName">
              <h4 class="rotulo">{{ t('labels.agents_proposed_feature') }}</h4>
              <p class="decision__feature"><code>{{ valoracion.featureName }}</code><template v-if="valoracion.parentFeature"> ← <code>{{ valoracion.parentFeature }}</code></template></p>
            </template>
            <template v-if="valoracion.files?.length">
              <h4 class="rotulo">{{ t('labels.agents_files_that_carry_it') }}</h4>
              <ul class="decision__lista"><li v-for="f in valoracion.files" :key="f"><code>{{ f }}</code></li></ul>
            </template>
          </section>

          <!-- the Product updater: how each product took the line's change -->
          <section v-else-if="pestana === 'products' && actualizacion" class="productos">
            <ul class="productos__lista">
              <li v-for="r in actualizacion.results" :key="r.id" class="productos__fila">
                <span class="resultado" :class="`resultado--${r.outcome}`">{{ t(`labels.${RESULTADO[r.outcome] ?? 'agents_product_failed'}`) }}</span>
                <span class="productos__nombre">{{ r.name }}</span>
                <span v-if="r.error" class="productos__error" :title="r.error">{{ r.error }}</span>
                <a v-if="issueDe(r.id)" :href="issueDe(r.id).webUrl" target="_blank" rel="noopener" class="productos__issue">
                  #{{ issueDe(r.id).number }} <i class="pi pi-external-link" aria-hidden="true"></i>
                </a>
              </li>
            </ul>
            <p v-if="actualizacion.broken.some((b) => b.fixRunId)" class="productos__nota">{{ t('labels.agents_fix_in_issue') }}</p>
          </section>

          <!-- an evolver: the plan it posted -->
          <section v-else-if="pestana === 'plan' && evolucion?.plan" class="decision">
            <MarkdownView :text="evolucion.plan.summary ?? ''" />
            <template v-if="evolucion.plan.steps?.length">
              <h4 class="rotulo">{{ t('labels.agents_plan_steps') }}</h4>
              <ol class="decision__lista"><li v-for="(s, i) in evolucion.plan.steps" :key="i"><MarkdownView :text="s" /></li></ol>
            </template>
            <template v-if="evolucion.plan.featureModel">
              <h4 class="rotulo">{{ t('labels.agents_feature_model') }}</h4>
              <MarkdownView :text="evolucion.plan.featureModel" />
            </template>
            <template v-if="evolucion.plan.products">
              <h4 class="rotulo">{{ t('labels.agents_plan_products') }}</h4>
              <MarkdownView :text="evolucion.plan.products" />
            </template>
            <!-- (only a product's change can serve the line; the line's own plan reaches the products through the Product updater) -->
            <p v-if="evolucion.plan.servesLine && tipo === 'product-evolver'" class="decision__nota">{{ t('labels.agents_serves_line') }}</p>
            <template v-if="evolucion.plan.risks">
              <h4 class="rotulo">{{ t('labels.agents_plan_risks') }}</h4>
              <MarkdownView :text="evolucion.plan.risks" />
            </template>
            <template v-if="evolucion.plan.questions?.length">
              <h4 class="rotulo">{{ t('labels.agents_plan_questions') }}</h4>
              <ul class="decision__lista"><li v-for="(q, i) in evolucion.plan.questions" :key="i"><MarkdownView :text="q" /></li></ul>
            </template>
          </section>

          <!-- an evolver: what the change it wrote does -->
          <section v-else-if="pestana === 'summary' && evolucion?.summary" class="decision">
            <MarkdownView :text="evolucion.summary" />
          </section>

          <!-- the resolver: the fix it proposes for a broken product -->
          <section v-else-if="pestana === 'fix' && arreglo" class="decision">
            <p v-if="arreglo.decision" class="decision__nota">{{ t(`labels.agents_fix_${arreglo.decision}`) }}</p>
            <MarkdownView :text="arreglo.markdown" />
          </section>

          <!-- the code: the merge request's, or the change written -->
          <FileChanges v-else-if="pestana === 'changes'" :files="ficheros" :total="totalFicheros" :merge-request="mr" />

          <RunTimeline v-else :run="run" />
        </div>

        <aside class="agd__chat">
          <RunChat :run="run" :suggestions="sugerencias" />
        </aside>
      </div>
    </template>
  </Drawer>
</template>

<style scoped>
.agd__cab {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.agd__titulo {
  font-size: 15px;
  font-weight: 600;
  color: var(--p-text-color);
}

.agd__estado {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: 12px;
}

.agd__punto {
  width: 7px;
  height: 7px;
  border-radius: 50%;
}

.agd__datos {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 28px;
  margin: 0 0 14px;
  font-size: 12px;
}

.dato dt {
  font-size: 11px;
  color: var(--p-text-muted-color);
}

.dato dd {
  margin: 2px 0 0;
  color: var(--p-text-color);
}

.dato a {
  color: var(--p-agent-color);
  text-decoration: none;
}

.dato .pi {
  font-size: 9px;
}

.agd__enlace {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 14px;
  padding: 10px 14px;
  border: 1px solid var(--p-agent-color);
  border-radius: 8px;
  background: var(--p-agent-highlight-soft);
  font-size: 13px;
  color: var(--p-text-color);
  text-decoration: none;
}

.agd__enlace > .pi:first-child {
  color: var(--p-agent-color);
}

.agd__fuera {
  margin-left: auto;
  font-size: 11px;
  color: var(--p-text-dim-color);
}

.agd__error {
  margin: 0 0 14px;
  padding: 10px 14px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--status-bad) 10%, transparent);
  font-size: 12.5px;
  color: var(--status-bad);
}

/* what it did on the left; the chat on the right, in view while the left is read */
.agd__cuerpo {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(300px, 360px);
  gap: 18px;
  align-items: start;
}

.agd__chat {
  position: sticky;
  top: 0;
  height: calc(100vh - 220px);
  min-height: 360px;
}

@media (max-width: 1000px) {
  .agd__cuerpo {
    grid-template-columns: minmax(0, 1fr);
  }

  .agd__chat {
    position: static;
    height: 460px;
  }
}

.agd__pestanas {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-bottom: 14px;
  border-bottom: 1px solid var(--p-content-border-color);
}

.pestana {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  margin-bottom: -1px;
  padding: 8px 12px;
  border: 0;
  border-bottom: 2px solid transparent;
  background: none;
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  color: var(--p-text-muted-color);
  cursor: pointer;
}

.pestana .pi {
  font-size: 12px;
}

.pestana:hover {
  color: var(--p-text-color);
}

.pestana--activa {
  border-bottom-color: var(--p-agent-color);
  color: var(--p-text-color);
}

.pestana__n {
  padding: 0 6px;
  border-radius: 999px;
  background: var(--p-content-hover-background);
  font-size: 11px;
  color: var(--p-text-secondary-color);
}

.decision {
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: 13px;
  line-height: 1.55;
  color: var(--p-text-color);
}

.decision__titulo {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
}

.decision__nota {
  margin: 0;
  padding: 8px 12px;
  border-radius: 6px;
  background: var(--p-content-hover-background);
  font-size: 12.5px;
  color: var(--p-text-secondary-color);
}

.decision h4 {
  margin: 8px 0 0;
}

.decision__feature {
  margin: 0;
}

.decision__lista {
  margin: 0;
  padding-left: 18px;
}

.productos__lista {
  margin: 0;
  padding: 0;
  list-style: none;
  border: 1px solid var(--p-content-border-color);
  border-radius: 6px;
  background: var(--p-content-background);
}

.productos__fila {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 12px;
  border-top: 1px solid var(--p-content-hover-background);
  font-size: 13px;
}

.productos__fila:first-child {
  border-top: 0;
}

.productos__nombre {
  font-weight: 500;
  color: var(--p-text-color);
}

.productos__error {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  color: var(--status-bad);
}

.agd__issues {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.agd__abrir {
  padding: 0 7px;
  border: 1px solid var(--p-content-border-color);
  border-radius: 999px;
  background: var(--p-content-background);
  font: inherit;
  font-size: 12px;
  color: var(--p-agent-color);
  cursor: pointer;
}

.agd__abrir:hover {
  border-color: var(--p-agent-color);
}

.productos__issue {
  margin-left: auto;
  font-size: 12px;
  color: var(--p-agent-color);
  text-decoration: none;
}

.productos__issue .pi {
  font-size: 9px;
}

.productos__nota {
  margin: 10px 0 0;
  font-size: 12.5px;
  color: var(--p-text-secondary-color);
}

.resultado {
  flex-shrink: 0;
  min-width: 84px;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--p-content-hover-background);
  font-size: 11px;
  font-weight: 500;
  text-align: center;
}

.resultado--clean {
  color: var(--status-ok);
}

.resultado--conflicts {
  background: var(--p-agent-highlight-soft);
  color: var(--p-agent-color);
}

.resultado--failed {
  color: var(--status-bad);
}

</style>

<style>
/* the panel is where a piece of work is read, with the chat beside it: it takes most of the window. PrimeVue's own
   `.p-drawer-right .p-drawer { width: 20rem }` is injected after the app's styles, so this has to be more specific than it. */
.p-drawer-right .p-drawer.agd {
  width: min(1760px, 98vw);
}
</style>
