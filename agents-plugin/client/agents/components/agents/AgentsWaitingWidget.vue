<script setup>
import { computed, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';

import agentApi from '../../api/agentApi.js';
import { AGENTS } from '../../agentsCatalog.js';
import { setWaiting } from '../../navBadge.js';
import { relativeAge } from '../activity/format.js';

/**
 * On LINEA's home: the agents' issues that wait for the person (a harvest, a plan, a fix, a suggestion), the latest few, each opening
 * its issue on the Agents pages. Nothing shows while none waits.
 */
defineProps({
  // the home's view (all, inbox, panel): the same in each
  view: { type: String, default: 'all' },
});

const { t } = useI18n();
const MAX = 4;

const waiting = ref([]);
const loaded = ref(false);
onMounted(async () => {
  try {
    const { issues = [] } = await agentApi.listIssues();
    waiting.value = issues.filter((i) => i.stage === 'waiting');
    setWaiting(waiting.value.length);
  } catch {
    // (the agents' service is down: the home goes on without it)
  } finally {
    loaded.value = true;
  }
});

const agentName = (id) => t(`labels.agent_${AGENTS.find((a) => a.id === id)?.key}_name`);
const keyOf = (i) => `${i.where.kind}:${i.where.id}#${i.number}`;
const shown = computed(() => waiting.value.slice(0, MAX));
</script>

<template>
  <section v-if="loaded && waiting.length" class="aww" :aria-label="t('labels.agents_widget_title')">
    <header class="aww__cab">
      <i class="pi pi-sparkles aww__icono" aria-hidden="true"></i>
      <h2 class="aww__titulo">{{ t('labels.agents_widget_title') }}</h2>
      <span class="aww__cuenta">{{ waiting.length }}</span>
      <RouterLink :to="{ name: 'agentes' }" class="aww__todo">{{ t('labels.agents_widget_all') }} <i class="pi pi-arrow-right" aria-hidden="true"></i></RouterLink>
    </header>
    <ul class="aww__lista">
      <li v-for="i in shown" :key="keyOf(i)">
        <RouterLink :to="{ name: 'agentes', query: { issue: keyOf(i) } }" class="aww__fila">
          <span class="aww__agente">{{ agentName(i.handler) }}</span>
          <span class="aww__que">{{ i.title }} <span class="aww__numero">#{{ i.number }}</span></span>
          <span class="aww__donde">{{ i.where.kind === 'line' ? i.where.name : `${i.where.name} · ${i.where.line?.name ?? ''}` }}</span>
          <span class="aww__cuando">{{ relativeAge(i.updatedAt) }}</span>
        </RouterLink>
      </li>
    </ul>
    <RouterLink v-if="waiting.length > MAX" :to="{ name: 'agentes' }" class="aww__mas">{{ t('labels.agents_widget_more', { n: waiting.length - MAX }) }}</RouterLink>
  </section>
</template>

<style scoped>
.aww {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 14px 16px;
  border: 1px solid var(--p-content-border-color);
  border-radius: 10px;
  background: var(--p-content-background);
}

.aww__cab {
  display: flex;
  align-items: center;
  gap: 8px;
}

.aww__icono {
  font-size: 13px;
  color: var(--p-agent-color);
}

.aww__titulo {
  margin: 0;
  font-size: 13.5px;
  font-weight: 600;
  color: var(--p-text-color);
}

.aww__cuenta {
  padding: 0 7px;
  border-radius: 999px;
  background: var(--status-warn-soft);
  font-size: 11px;
  font-weight: 700;
  color: var(--status-warn);
}

.aww__todo {
  margin-left: auto;
  font-size: 12px;
  color: var(--p-agent-color);
  text-decoration: none;
}

.aww__todo .pi {
  font-size: 10px;
}

.aww__lista {
  margin: 0;
  padding: 0;
  list-style: none;
}

.aww__lista li + li {
  border-top: 1px solid var(--p-content-border-color);
}

.aww__fila {
  display: grid;
  grid-template-columns: 110px minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 10px;
  padding: 7px 4px;
  font-size: 12.5px;
  color: var(--p-text-color);
  text-decoration: none;
}

.aww__fila:hover {
  background: var(--p-content-hover-background);
}

.aww__agente {
  font-weight: 600;
  color: var(--p-agent-color);
}

.aww__que {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.aww__numero,
.aww__donde,
.aww__cuando,
.aww__mas {
  font-size: 11.5px;
  color: var(--p-text-muted-color);
}

.aww__donde {
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.aww__mas {
  margin: 0;
  color: var(--p-agent-color);
  text-decoration: none;
}

@media (max-width: 600px) {
  .aww__fila {
    grid-template-columns: minmax(0, 1fr) auto;
  }

  .aww__agente,
  .aww__donde {
    display: none;
  }
}
</style>
