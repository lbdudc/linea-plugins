<script setup>
import Button from 'primevue/button';
import Textarea from 'primevue/textarea';
import { nextTick, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import agentApi from '../../api/agentApi.js';
import { notify } from '../../notify.js';
import MarkdownView from './MarkdownView.vue';

/**
 * The chat beside a run: questions about it. The agent reads the run (its steps, the files it looked at, what it concluded) and
 * answers; the conversation is kept per run and per person.
 */
const props = defineProps({
  run: { type: Object, required: true },
  suggestions: { type: Array, default: () => [] },
});

const { t } = useI18n();

const mensajes = ref([]);
const entrada = ref('');
const enviando = ref(false);
const cargando = ref(false);
const threadId = ref(null);
const lista = ref(null);

const bajar = async () => {
  await nextTick();
  if (lista.value) lista.value.scrollTop = lista.value.scrollHeight;
};

// the conversation so far about this run, if there was one
async function cargar() {
  enviando.value = false;
  threadId.value = null;
  mensajes.value = [];
  const lineId = props.run.scope?.lineId;
  if (!lineId) return;
  const runId = String(props.run._id);
  cargando.value = true;
  try {
    const [hilo] = await agentApi.knowledgeThreads({ lineId, runId });
    if (hilo && String(props.run._id) === runId) {
      threadId.value = hilo._id;
      mensajes.value = (await agentApi.knowledgeMessages(hilo._id)).map((m) => ({ role: m.role, content: m.content }));
    }
  } catch {
    // no earlier conversation to show: it starts empty
  } finally {
    cargando.value = false;
    bajar();
  }
}
watch(() => String(props.run._id), cargar, { immediate: true });

async function enviar(texto = entrada.value) {
  const content = String(texto ?? '').trim();
  if (!content || enviando.value) return;
  entrada.value = '';
  mensajes.value.push({ role: 'user', content });
  enviando.value = true;
  bajar();
  try {
    const r = await agentApi.knowledgeAsk({ lineId: props.run.scope?.lineId, runId: String(props.run._id), threadId: threadId.value, content });
    threadId.value = r.threadId;
    mensajes.value.push({ role: 'assistant', content: r.reply });
  } catch (e) {
    notify({ type: 'negative', message: e?.response?.data?.error ?? e?.message ?? t('labels.agents_load_error') });
  } finally {
    enviando.value = false;
    bajar();
  }
}

const onTecla = (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    enviar();
  }
};
</script>

<template>
  <section class="chat">
    <header class="chat__cab">
      <i class="pi pi-sparkles chat__icono" aria-hidden="true"></i>
      <div>
        <h3 class="chat__titulo">{{ t('labels.agents_chat_title') }}</h3>
        <p class="chat__sub">{{ t('labels.agents_chat_hint') }}</p>
      </div>
    </header>

    <div ref="lista" class="chat__mensajes">
      <p v-if="cargando" class="chat__vacio"><i class="pi pi-spin pi-spinner" aria-hidden="true"></i></p>
      <template v-else-if="mensajes.length">
        <div v-for="(m, i) in mensajes" :key="i" class="mensaje" :class="`mensaje--${m.role}`">
          <MarkdownView v-if="m.role === 'assistant'" :text="m.content" />
          <template v-else>{{ m.content }}</template>
        </div>
      </template>
      <div v-else class="chat__sugerencias">
        <button v-for="s in suggestions" :key="s" type="button" class="sugerencia" @click="enviar(s)">{{ s }}</button>
      </div>
      <p v-if="enviando" class="mensaje mensaje--assistant mensaje--pensando">
        <i class="pi pi-spin pi-spinner" aria-hidden="true"></i> {{ t('labels.agents_chat_thinking') }}
      </p>
    </div>

    <form class="chat__entrada" @submit.prevent="enviar()">
      <Textarea
        v-model="entrada"
        :placeholder="t('labels.agents_chat_placeholder')"
        :disabled="enviando"
        rows="2"
        auto-resize
        class="chat__campo"
        @keydown="onTecla"
      />
      <Button type="submit" icon="pi pi-send" :aria-label="t('labels.agents_chat_send')" :loading="enviando" :disabled="!entrada.trim()" />
    </form>
  </section>
</template>

<style scoped>
.chat {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  border: 1px solid var(--p-content-border-color);
  border-radius: 8px;
  background: var(--p-content-background);
}

.chat__cab {
  display: flex;
  gap: 10px;
  padding: 12px 14px;
  border-bottom: 1px solid var(--p-content-border-color);
}

.chat__icono {
  margin-top: 2px;
  color: var(--p-agent-color);
}

.chat__titulo {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--p-text-color);
}

.chat__sub {
  margin: 2px 0 0;
  font-size: 11.5px;
  line-height: 1.4;
  color: var(--p-text-muted-color);
}

/* a conversation: the one part of the panel that scrolls on its own, so the box to write stays in view */
.chat__mensajes {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 8px;
  min-height: 160px;
  padding: 12px 14px;
  overflow-y: auto;
}

.chat__vacio {
  margin: auto;
  color: var(--p-text-muted-color);
}

.chat__sugerencias {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  margin-top: auto;
}

.sugerencia {
  padding: 6px 10px;
  border: 1px solid var(--p-content-border-color);
  border-radius: 999px;
  background: transparent;
  font: inherit;
  font-size: 12px;
  color: var(--p-text-secondary-color);
  text-align: left;
  cursor: pointer;
}

.sugerencia:hover {
  border-color: var(--p-agent-color);
  color: var(--p-agent-color);
}

.mensaje {
  max-width: 92%;
  margin: 0;
  padding: 7px 10px;
  border-radius: 8px;
  font-size: 12.5px;
  line-height: 1.45;
  overflow-wrap: anywhere;
}

.mensaje--user {
  align-self: flex-end;
  white-space: pre-wrap;
  color: var(--p-text-color);
  background: var(--p-agent-highlight);
}

.mensaje--assistant {
  align-self: flex-start;
  color: var(--p-text-color);
  border: 1px solid var(--p-content-border-color);
}

.mensaje--pensando {
  color: var(--p-text-muted-color);
}

.chat__entrada {
  display: flex;
  align-items: flex-end;
  gap: 6px;
  padding: 10px 12px;
  border-top: 1px solid var(--p-content-border-color);
}

.chat__campo {
  flex: 1;
  font-size: 12.5px;
}
</style>
