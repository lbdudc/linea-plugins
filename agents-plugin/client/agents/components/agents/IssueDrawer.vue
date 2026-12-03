<script setup>
import Drawer from 'primevue/drawer';
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import agentApi from '../../api/agentApi.js';
import { AGENTS } from '../../agentsCatalog.js';
import { relativeAge } from '../activity/format.js';
import { runStatusLabel, runStatusStyle } from '../activity/runStatus.js';
import MarkdownView from './MarkdownView.vue';
import SkeletonRows from './SkeletonRows.vue';
import StageChip from './StageChip.vue';
import RunChat from './RunChat.vue';
import FileChanges from './FileChanges.vue';
import { mergeRequestRoute } from './mergeRequestLink.js';
import { evolverDetail, harvesterDetail, proposedChanges, updaterDetail } from './runDetail.js';

/**
 * One issue, in a side panel: where it stands and what is left for a person to do, with the buttons to do it (approve, reject, hand it
 * to an evolver...), its conversation (the agents' comments told apart from people's) with a box to answer in, and what the agents did
 * on it, each piece opening in full. A chat beside them asks about the agents' latest work on it. What a person does here is written
 * on the issue through LINEA, under their name, exactly as if they had done it on the git host.
 */
const props = defineProps({
  modelValue: { type: Boolean, default: false },
  // the issue as the list has it: `{ where, number, title, stage, handler, openedBy, webUrl, ... }`
  issue: { type: Object, default: null },
});
const emit = defineEmits(['update:modelValue', 'open-run', 'changed']);

const { t, te } = useI18n();

const pestana = ref('conversation');
const detalle = ref(null);
const cargando = ref(false);
const error = ref('');

async function cargar() {
  if (!props.issue || !props.modelValue) return;
  const { where, number } = props.issue;
  cargando.value = true;
  error.value = '';
  try {
    const found = await agentApi.getIssue({ kind: where.kind, id: where.id, number });
    // (the person may have opened another issue meanwhile)
    if (props.issue?.number === number && props.issue?.where.id === where.id) detalle.value = found;
  } catch (e) {
    error.value = e?.response?.data?.error ?? t('labels.agents_load_error');
  } finally {
    cargando.value = false;
  }
}
watch(() => [props.issue?.where?.id, props.issue?.number, props.modelValue], () => {
  detalle.value = null;
  pestana.value = 'conversation';
  cargar();
}, { immediate: true });

const issue = computed(() => ({ ...(props.issue ?? {}), ...(detalle.value?.issue ?? {}) }));
const comentarios = computed(() => detalle.value?.comments ?? []);
// the conversation in time: what was said, each piece of the agents' work, and what people did from these pages (with the labels)
const cronologia = computed(() => [
  ...comentarios.value.map((c) => ({ type: 'comment', key: `c${c.id}`, at: c.createdAt, c })),
  ...(detalle.value?.runs ?? []).map((run) => ({ type: 'run', key: `r${run._id}`, at: run.createdAt, run })),
  ...(detalle.value?.actions ?? []).map((a, i) => ({ type: 'action', key: `a${i}`, at: a.at, a })),
  // labels changed on the git host itself (what was done from these pages is told above)
  ...(detalle.value?.labelChanges ?? []).map((l, i) => ({
    type: 'action', key: `l${i}`, at: l.at, a: { action: 'labels', by: l.by, labelsAdded: l.added, labelsRemoved: l.removed },
  })),
].sort((x, y) => new Date(x.at ?? 0) - new Date(y.at ?? 0)));
const runs = computed(() => detalle.value?.runs ?? []);
const ultimo = computed(() => runs.value.at(-1) ?? null);

// the file changes proposed on it: those of the latest piece of the agents' work that touches files
const propuestos = computed(() => proposedChanges(runs.value));
// where the whole diff is, on the host, when a file comes without one
const mrPropuesto = computed(() => {
  const run = propuestos.value?.run;
  if (!run) return null;
  if (run.agentType === 'harvester') return harvesterDetail(run).mergeRequest;
  if (run.agentType === 'product-updater') return updaterDetail(run).mergeRequest;
  if (run.agentType === 'sync') return null;
  return evolverDetail(run).mergeRequest;
});
// none yet: a plan comes before the code
const sinCambios = computed(() => (issue.value.labels ?? []).includes('plan::proposed')
  ? t('labels.agents_no_changes_plan')
  : t('labels.agents_no_changes'));

// the resolver ('sync') works for the Product updater
const agentKey = (id) => AGENTS.find((a) => a.id === (id === 'sync' ? 'product-updater' : id))?.key;
const agentName = (id) => (id ? t(`labels.agent_${agentKey(id)}_name`) : null);

// the line by its name too: two lines can have issues with the same title
const donde = computed(() => (issue.value.where?.kind === 'line' ? `${t('labels.agents_the_line')} · ${issue.value.where.name}` : issue.value.where?.name));

// what is left for a person, by stage (and by agent, when it waits on them)
// the agent's last try on it, when it failed (and whether it failed twice in a row: then it waits for a person to write)
const fallo = computed(() => {
  const mine = runs.value.filter((r) => r.agentType === issue.value.handler);
  const last = mine.at(-1);
  if (!last || last.status !== 'failed') return null;
  const twice = mine.length >= 2 && mine.at(-2).status === 'failed';
  return { error: last.error ?? '', twice };
});

const queHacer = computed(() => {
  const { stage, handler, where, labels } = issue.value;
  if (fallo.value && ['queued', 'working'].includes(stage)) {
    return t(fallo.value.twice ? 'labels.agents_todo_failed_twice' : 'labels.agents_todo_failed', { error: fallo.value.error });
  }
  if ((labels ?? []).includes('update::resolve-by-hand') && stage === 'waiting') return t('labels.agents_todo_by_hand');
  if (contexto.value === 'suggestion') return t('labels.agents_todo_suggestion');
  if (stage === 'waiting' && handler) return t(`labels.agents_todo_waiting_${agentKey(handler)}`);
  if (stage === 'none') return t(where?.kind === 'line' ? 'labels.agents_todo_none_line' : 'labels.agents_todo_none_product');
  return te(`labels.agents_todo_${stage}`) ? t(`labels.agents_todo_${stage}`) : '';
});

// --- what a person can do on it (the service says which actions fit: `issue.actions`) ---

// what the issue waits on, which names the buttons: a harvest, a plan, an evolver's suggestion, a fix
const contexto = computed(() => {
  const { stage, handler, labels = [] } = issue.value;
  if (labels.includes('plan::proposed')) return 'plan';
  if (labels.includes('update::fix-proposed')) return 'fix';
  if (labels.includes('evolver::suggestion') && !labels.includes('agent::evolve')) return 'suggestion';
  if (handler === 'harvester' && stage === 'waiting') return 'harvester';
  return null;
});
const acciones = computed(() => issue.value.actions ?? []);
const botones = computed(() => acciones.value.filter((a) => a !== 'comment'));
const pideCambios = computed(() => contexto.value === 'plan' || contexto.value === 'fix');

const texto = ref('');
const actuando = ref('');
const confirmar = ref('');
const aviso = ref(null); // { ok, text }

function etiqueta(action) {
  if ((action === 'approve' || action === 'reject') && contexto.value) return t(`labels.agents_act_${action}_${contexto.value}`);
  return t(`labels.agents_act_${action}`);
}
const icono = { approve: 'pi pi-check', reject: 'pi pi-times', evolve: 'pi pi-sparkles', close: 'pi pi-lock', comment: 'pi pi-send' };
// rejecting or closing asks twice (the issue can still be reopened on the git host)
const pideConfirmar = (action) => action === 'reject' || action === 'close';

async function actuar(action) {
  if (!props.issue || actuando.value) return;
  if (pideConfirmar(action) && confirmar.value !== action) {
    confirmar.value = action;
    return;
  }
  confirmar.value = '';
  const { where, number } = props.issue;
  actuando.value = action;
  aviso.value = null;
  try {
    const { woke } = await agentApi.actOnIssue({
      kind: where.kind, id: where.id, number, lineId: where.line?.id ?? where.id, action, body: texto.value.trim() || undefined,
    });
    texto.value = '';
    aviso.value = { ok: true, text: woke ? t('labels.agents_act_done', { agent: agentName(woke) }) : t('labels.agents_act_done_plain') };
    emit('changed');
    await cargar();
  } catch (e) {
    const reason = e?.response?.data?.error;
    const stale = reason === 'errors.action_not_allowed';
    aviso.value = { ok: false, text: stale ? t('labels.agents_act_not_allowed') : t('labels.agents_act_failed', { reason: reason ?? e?.message ?? '' }) };
    if (stale) cargar();
  } finally {
    actuando.value = '';
  }
}
watch(() => [props.issue?.where?.id, props.issue?.number], () => {
  texto.value = '';
  aviso.value = null;
  confirmar.value = '';
});

// what each run was, in a few words
function queFue(run) {
  if (run.agentType === 'harvester') {
    const d = harvesterDetail(run);
    return t('labels.agents_run_harvest', { mr: d.mergeRequest?.number ?? '?', product: d.product?.name ?? '' });
  }
  if (run.agentType === 'product-updater') return t('labels.agents_run_update', { mr: updaterDetail(run).mergeRequest?.number ?? '?' });
  if (run.agentType === 'sync') return t('labels.agents_run_fix');
  return evolverDetail(run).mode === 'implement' ? t('labels.agents_run_implement') : t('labels.agents_run_plan');
}

const sugerencias = computed(() => [t('labels.agents_chat_suggest_why'), t('labels.agents_chat_suggest_risk')]);
</script>

<template>
  <Drawer :visible="modelValue" position="right" class="isd" @update:visible="emit('update:modelValue', $event)">
    <template #header>
      <div v-if="issue.number" class="isd__cab">
        <div class="isd__titulo">{{ issue.title }} <span class="isd__numero">#{{ issue.number }}</span></div>
        <StageChip :stage="issue.stage" />
        <RouterLink v-if="mergeRequestRoute(issue)" :to="mergeRequestRoute(issue)" class="isd__mr">
          <i class="pi pi-arrow-right-arrow-left" aria-hidden="true"></i> {{ t('labels.agents_open_merge_request', { mr: issue.mergeRequest.number }) }}
        </RouterLink>
      </div>
    </template>

    <template v-if="issue.number">
      <dl class="isd__datos">
        <div class="dato"><dt>{{ t('labels.agents_col_where') }}</dt><dd>{{ donde }}<template v-if="issue.where?.kind === 'product'"> · {{ issue.where.line.name }}</template></dd></div>
        <div class="dato"><dt>{{ t('labels.agents_col_agent') }}</dt><dd>{{ agentName(issue.handler) ?? '—' }}</dd></div>
        <div v-if="issue.openedBy && issue.openedBy !== issue.handler" class="dato"><dt>{{ t('labels.agents_opened_by_label') }}</dt><dd>{{ agentName(issue.openedBy) }}</dd></div>
        <div v-if="issue.author" class="dato"><dt>{{ t('labels.agents_author') }}</dt><dd>{{ issue.author }}</dd></div>
        <div class="dato"><dt>{{ t('labels.agents_col_updated') }}</dt><dd :title="issue.updatedAt">{{ relativeAge(issue.updatedAt) }}</dd></div>
        <div class="dato"><dt>{{ t('labels.agents_on_host') }}</dt><dd><a :href="issue.webUrl" target="_blank" rel="noopener">#{{ issue.number }} <i class="pi pi-external-link" aria-hidden="true"></i></a><template v-if="issue.mergeRequest?.webUrl"> · <a :href="issue.mergeRequest.webUrl" target="_blank" rel="noopener">!{{ issue.mergeRequest.number }} <i class="pi pi-external-link" aria-hidden="true"></i></a></template></dd></div>
      </dl>

      <!-- what is left for a person -->
      <div v-if="queHacer" class="isd__hacer" :class="{ 'isd__hacer--espera': issue.stage === 'waiting' }">
        <i :class="issue.stage === 'waiting' ? 'pi pi-user' : 'pi pi-info-circle'" aria-hidden="true"></i>
        <span class="isd__hacer-texto">{{ queHacer }}</span>
        <div v-if="botones.length" class="isd__botones">
          <button
            v-for="a in botones"
            :key="a"
            type="button"
            class="accion"
            :class="[`accion--${a}`, { 'accion--confirmar': confirmar === a }]"
            :disabled="Boolean(actuando)"
            @click="actuar(a)"
          >
            <i :class="actuando === a ? 'pi pi-spin pi-spinner' : icono[a]" aria-hidden="true"></i>
            {{ confirmar === a ? t('labels.agents_act_confirm') : etiqueta(a) }}
          </button>
        </div>
      </div>
      <p v-if="aviso" class="isd__aviso" :class="aviso.ok ? 'isd__aviso--ok' : 'isd__aviso--mal'" role="status">{{ aviso.text }}</p>
      <p v-if="error" class="isd__error">{{ error }}</p>

      <div class="isd__cuerpo">
        <div class="isd__principal">
          <div class="isd__pestanas" role="tablist">
            <button type="button" role="tab" class="pestana" :class="{ 'pestana--activa': pestana === 'conversation' }" :aria-selected="pestana === 'conversation'" @click="pestana = 'conversation'">
              <i class="pi pi-comments" aria-hidden="true"></i> {{ t('labels.agents_tab_conversation') }}
              <span v-if="comentarios.length" class="pestana__n">{{ comentarios.length }}</span>
            </button>
            <button type="button" role="tab" class="pestana" :class="{ 'pestana--activa': pestana === 'work' }" :aria-selected="pestana === 'work'" @click="pestana = 'work'">
              <i class="pi pi-sparkles" aria-hidden="true"></i> {{ t('labels.agents_tab_agents_work') }}
              <span v-if="runs.length" class="pestana__n">{{ runs.length }}</span>
            </button>
            <button type="button" role="tab" class="pestana" :class="{ 'pestana--activa': pestana === 'changes' }" :aria-selected="pestana === 'changes'" @click="pestana = 'changes'">
              <i class="pi pi-file-edit" aria-hidden="true"></i> {{ t('labels.agents_tab_proposed_changes') }}
              <span v-if="propuestos" class="pestana__n">{{ propuestos.total }}</span>
            </button>
          </div>

          <SkeletonRows v-if="cargando && !detalle" :rows="3" :columns="['120px', '1fr', '60px']" />

          <!-- the issue and what was said in it -->
          <section v-else-if="pestana === 'conversation'" class="conversacion">
            <article class="mensaje mensaje--abre">
              <header class="mensaje__cab">
                <span class="mensaje__quien">{{ issue.openedBy ? agentName(issue.openedBy) : issue.author }}</span>
                <span v-if="issue.openedBy" class="insignia">{{ t('labels.agents_agent_badge') }}</span>
                <span class="mensaje__cuando" :title="issue.createdAt">{{ relativeAge(issue.createdAt) }}</span>
              </header>
              <MarkdownView v-if="detalle?.issue?.description" :text="detalle.issue.description" />
              <p v-else class="isd__vacio">{{ t('labels.agents_no_description') }}</p>
            </article>
            <template v-for="e in cronologia" :key="e.key">
              <article v-if="e.type === 'comment'" class="mensaje" :class="{ 'mensaje--agente': e.c.agent }">
                <header class="mensaje__cab">
                  <span class="mensaje__quien">{{ e.c.agent ? agentName(e.c.agent) : e.c.author }}</span>
                  <span v-if="e.c.agent" class="insignia">{{ t('labels.agents_agent_badge') }}</span>
                  <span class="mensaje__cuando" :title="e.c.createdAt">{{ relativeAge(e.c.createdAt) }}</span>
                </header>
                <MarkdownView :text="e.c.body" />
              </article>
              <!-- an agent worked on it: opens the run -->
              <button v-else-if="e.type === 'run'" type="button" class="suceso suceso--run" @click="emit('open-run', e.run)">
                <i class="pi pi-sparkles" aria-hidden="true"></i>
                <span><strong>{{ agentName(e.run.agentType) }}</strong> · {{ queFue(e.run) }}</span>
                <span class="suceso__estado" :style="{ color: runStatusStyle(e.run).fg }">{{ runStatusLabel(e.run) }}</span>
                <span class="suceso__cuando" :title="e.at">{{ relativeAge(e.at) }}</span>
              </button>
              <!-- a person acted on it from these pages -->
              <div v-else class="suceso">
                <i :class="icono[e.a.action] ?? 'pi pi-tag'" aria-hidden="true"></i>
                <span><strong>{{ e.a.by ?? t('labels.agents_tl_someone') }}</strong> {{ t(`labels.agents_tl_${e.a.action}`) }}</span>
                <span class="suceso__etiquetas">
                  <code v-for="l in e.a.labelsAdded" :key="`+${l}`" class="etiqueta etiqueta--mas">+{{ l }}</code>
                  <code v-for="l in e.a.labelsRemoved" :key="`-${l}`" class="etiqueta etiqueta--menos">−{{ l }}</code>
                </span>
                <span class="suceso__cuando" :title="e.at">{{ relativeAge(e.at) }}</span>
              </div>
            </template>

            <!-- the person answers: on a plan or a fix, that is asking for changes -->
            <form v-if="acciones.includes('comment')" class="responder" @submit.prevent="actuar('comment')">
              <textarea
                v-model="texto"
                class="responder__texto"
                rows="3"
                :placeholder="pideCambios ? t('labels.agents_act_placeholder_change') : t('labels.agents_act_placeholder')"
                @keydown.ctrl.enter.prevent="texto.trim() && actuar('comment')"
              ></textarea>
              <div class="responder__pie">
                <span class="responder__nota">{{ botones.some(pideConfirmar) ? t('labels.agents_act_hint') : '' }}</span>
                <button type="submit" class="accion accion--approve" :disabled="!texto.trim() || Boolean(actuando)">
                  <i :class="actuando === 'comment' ? 'pi pi-spin pi-spinner' : icono.comment" aria-hidden="true"></i>
                  {{ pideCambios ? t('labels.agents_act_ask_changes') : t('labels.agents_act_comment') }}
                </button>
              </div>
            </form>
          </section>

          <!-- the file changes proposed on it, read here rather than on the git host -->
          <section v-else-if="pestana === 'changes'" class="propuestos">
            <template v-if="propuestos">
              <div class="propuestos__cab">
                <span><strong>{{ agentName(propuestos.run.agentType) }}</strong> · {{ queFue(propuestos.run) }}</span>
                <span class="propuestos__cuando" :title="propuestos.run.createdAt">{{ relativeAge(propuestos.run.createdAt) }}</span>
                <a v-if="mrPropuesto?.webUrl" :href="mrPropuesto.webUrl" target="_blank" rel="noopener" class="propuestos__mr">!{{ mrPropuesto.number }} <i class="pi pi-external-link" aria-hidden="true"></i></a>
                <button type="button" class="propuestos__run" @click="emit('open-run', propuestos.run)">{{ t('labels.agents_open_the_work') }} <i class="pi pi-chevron-right" aria-hidden="true"></i></button>
              </div>
              <FileChanges :files="propuestos.files" :total="propuestos.total" :merge-request="mrPropuesto" />
            </template>
            <p v-else class="isd__vacio">{{ sinCambios }}</p>
          </section>

          <!-- what the agents did on it -->
          <section v-else class="trabajo">
            <p v-if="!runs.length" class="isd__vacio">{{ t('labels.agents_no_work_on_issue') }}</p>
            <ol v-else class="trabajo__lista">
              <li v-for="r in runs" :key="r._id">
                <button type="button" class="pieza" @click="emit('open-run', r)">
                  <span class="pieza__agente">{{ agentName(r.agentType) }}</span>
                  <span class="pieza__que">{{ queFue(r) }}</span>
                  <span class="pieza__estado" :style="{ color: runStatusStyle(r).fg }">
                    <span class="punto" :style="{ background: runStatusStyle(r).dot }" aria-hidden="true"></span>
                    {{ runStatusLabel(r) }}
                  </span>
                  <span class="pieza__cuando" :title="r.createdAt">{{ relativeAge(r.createdAt) }}</span>
                  <i class="pi pi-chevron-right" aria-hidden="true"></i>
                </button>
              </li>
            </ol>
          </section>
        </div>

        <aside class="isd__chat">
          <RunChat v-if="ultimo" :run="ultimo" :suggestions="sugerencias" />
          <p v-else class="isd__sinchat">{{ t('labels.agents_chat_after_work') }}</p>
        </aside>
      </div>
    </template>
  </Drawer>
</template>

<style scoped>
.isd__cab {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  min-width: 0;
}

.isd__mr {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 10px;
  border-radius: 999px;
  background: var(--p-agent-highlight-soft);
  font-size: 12px;
  font-weight: 600;
  color: var(--p-agent-color);
  text-decoration: none;
}

.isd__mr .pi {
  font-size: 10px;
}

.isd__mr:hover,
.isd__mr:focus-visible {
  text-decoration: underline;
  outline: none;
}

.isd__titulo {
  font-size: 15px;
  font-weight: 600;
  color: var(--p-text-color);
}

.isd__numero {
  font-weight: 400;
  color: var(--p-text-muted-color);
}

.isd__datos {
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

.isd__hacer {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 14px;
  padding: 10px 14px;
  border: 1px solid var(--p-content-border-color);
  border-radius: 8px;
  background: var(--p-content-background);
  font-size: 13px;
  color: var(--p-text-secondary-color);
}

.isd__hacer--espera {
  border-color: var(--p-agent-color);
  background: var(--p-agent-highlight-soft);
  color: var(--p-text-color);
}

.isd__hacer > .pi:first-child {
  color: var(--p-agent-color);
}

.isd__hacer {
  flex-wrap: wrap;
}

.isd__hacer-texto {
  flex: 1 1 260px;
}

.isd__botones {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-left: auto;
}

.accion {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 11px;
  border: 1px solid var(--p-content-border-color);
  border-radius: 6px;
  background: var(--p-content-background);
  font: inherit;
  font-size: 12.5px;
  font-weight: 500;
  color: var(--p-text-color);
  cursor: pointer;
  white-space: nowrap;
}

.accion .pi {
  font-size: 11px;
}

.accion:hover:not(:disabled) {
  background: var(--p-content-hover-background);
}

.accion:disabled {
  opacity: 0.55;
  cursor: default;
}

.accion--approve,
.accion--evolve {
  border-color: var(--p-agent-color);
  background: var(--p-agent-color);
  color: var(--p-primary-contrast-color, #fff);
}

.accion--approve:hover:not(:disabled),
.accion--evolve:hover:not(:disabled) {
  background: var(--p-agent-color);
  filter: brightness(1.08);
}

.accion--confirmar {
  border-color: var(--status-bad);
  color: var(--status-bad);
}

.isd__aviso {
  margin: -6px 0 14px;
  font-size: 12.5px;
}

.isd__aviso--ok {
  color: var(--status-ok);
}

.isd__aviso--mal {
  color: var(--status-bad);
}

/* what happened between the comments: the agents' work, people's actions */
.suceso {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 10px;
  margin: 0 0 0 14px;
  padding: 4px 10px;
  border: 0;
  border-left: 2px solid var(--p-content-border-color);
  background: none;
  font: inherit;
  font-size: 12px;
  text-align: left;
  color: var(--p-text-secondary-color);
}

.suceso > .pi {
  font-size: 11px;
  color: var(--p-text-muted-color);
}

.suceso--run {
  cursor: pointer;
}

.suceso--run > .pi {
  color: var(--p-agent-color);
}

.suceso--run:hover {
  border-left-color: var(--p-agent-color);
  color: var(--p-text-color);
}

.suceso strong {
  font-weight: 600;
  color: var(--p-text-color);
}

.suceso__estado {
  font-size: 11.5px;
}

.suceso__etiquetas {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 4px;
}

.etiqueta {
  padding: 0 5px;
  border-radius: 4px;
  font-size: 11px;
}

.etiqueta--mas {
  background: var(--status-ok-soft);
  color: var(--status-ok);
}

.etiqueta--menos {
  background: var(--p-content-hover-background);
  color: var(--p-text-muted-color);
  text-decoration: line-through;
}

.suceso__cuando {
  margin-left: auto;
  font-size: 11.5px;
  color: var(--p-text-muted-color);
}

.responder {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 4px;
}

.responder__texto {
  width: 100%;
  padding: 9px 12px;
  border: 1px solid var(--p-content-border-color);
  border-radius: 8px;
  background: var(--p-content-background);
  font: inherit;
  font-size: 13px;
  color: var(--p-text-color);
  resize: vertical;
}

.responder__texto:focus {
  outline: 2px solid var(--p-agent-highlight-soft);
  border-color: var(--p-agent-color);
}

.responder__pie {
  display: flex;
  align-items: center;
  gap: 10px;
}

.responder__nota {
  flex: 1;
  font-size: 11.5px;
  color: var(--p-text-muted-color);
}

.isd__error {
  margin: 0 0 14px;
  font-size: 12.5px;
  color: var(--status-bad);
}

.isd__vacio,
.isd__sinchat {
  margin: 0;
  padding: 12px 0;
  font-size: 12.5px;
  color: var(--p-text-muted-color);
}

.isd__sinchat {
  padding: 14px;
  border: 1px dashed var(--p-content-border-color);
  border-radius: 8px;
}

/* the issue on the left; the chat on the right, in view while the left is read */
.isd__cuerpo {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(300px, 360px);
  gap: 18px;
  align-items: start;
}

.isd__chat {
  position: sticky;
  top: 0;
  height: calc(100vh - 240px);
  min-height: 360px;
}

@media (max-width: 1000px) {
  .isd__cuerpo {
    grid-template-columns: minmax(0, 1fr);
  }

  .isd__chat {
    position: static;
    height: 460px;
  }
}

.propuestos {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.propuestos__cab {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 14px;
  font-size: 13px;
  color: var(--p-text-secondary-color);
}

.propuestos__cab strong {
  color: var(--p-text-color);
}

.propuestos__cuando {
  font-size: 12px;
  color: var(--p-text-muted-color);
}

.propuestos__mr {
  font-size: 12.5px;
  color: var(--p-agent-color);
  text-decoration: none;
}

.propuestos__mr .pi,
.propuestos__run .pi {
  font-size: 10px;
}

.propuestos__run {
  margin-left: auto;
  padding: 0;
  border: 0;
  background: none;
  font: inherit;
  font-size: 12.5px;
  color: var(--p-agent-color);
  cursor: pointer;
}

.isd__pestanas {
  display: flex;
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

.conversacion {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.mensaje {
  padding: 10px 14px;
  border: 1px solid var(--p-content-border-color);
  border-radius: 8px;
  background: var(--p-content-background);
  font-size: 13px;
  line-height: 1.55;
  color: var(--p-text-color);
}

.mensaje--agente,
.mensaje--abre {
  border-left: 3px solid var(--p-agent-color);
}

.mensaje__cab {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 6px;
}

.mensaje__quien {
  font-size: 12.5px;
  font-weight: 600;
}

.insignia {
  padding: 0 6px;
  border-radius: 999px;
  background: var(--p-agent-highlight-soft);
  font-size: 10.5px;
  color: var(--p-agent-color);
}

.mensaje__cuando {
  margin-left: auto;
  font-size: 11.5px;
  color: var(--p-text-muted-color);
}

.trabajo__lista {
  margin: 0;
  padding: 0;
  list-style: none;
  border: 1px solid var(--p-content-border-color);
  border-radius: 8px;
  background: var(--p-content-background);
}

.trabajo__lista li + li {
  border-top: 1px solid var(--p-content-border-color);
}

.pieza {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  padding: 10px 14px;
  border: 0;
  background: transparent;
  font: inherit;
  font-size: 13px;
  text-align: left;
  color: var(--p-text-color);
  cursor: pointer;
}

.pieza:hover {
  background: var(--hover-veil);
}

.pieza__agente {
  min-width: 120px;
  font-weight: 600;
}

.pieza__que {
  flex: 1;
  min-width: 0;
  color: var(--p-text-secondary-color);
}

.pieza__estado {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  white-space: nowrap;
}

.punto {
  width: 7px;
  height: 7px;
  border-radius: 50%;
}

.pieza__cuando {
  font-size: 12px;
  color: var(--p-text-muted-color);
  white-space: nowrap;
}

.pieza .pi {
  font-size: 10px;
  color: var(--p-text-dim-color);
}
</style>

<style>
/* like the run's panel: most of the window, more specific than PrimeVue's `.p-drawer-right .p-drawer` */
.p-drawer-right .p-drawer.isd {
  width: min(1760px, 98vw);
}
</style>
