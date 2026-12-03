<script setup>
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import PatchView from './PatchView.vue';

/**
 * Files changed, one at a time: the list on the left (each with how many lines it adds and removes), the diff of the one picked on
 * the right. Used by a run's panel and by an issue's (what is proposed on it), so a person reads the changes in LINEA, not on the
 * git host.
 */
const props = defineProps({
  // [{ name, status: added | deleted | modified | renamed | model, additions, deletions, patch }] (`patch` null: no diff to show)
  files: { type: Array, default: () => [] },
  // how many files there are (more than `files` when the host gave only the first ones)
  total: { type: Number, default: 0 },
  // where the whole diff is when a file comes without one: { number, webUrl }
  mergeRequest: { type: Object, default: null },
});

const { t } = useI18n();

const elegido = ref(0);
watch(() => props.files, () => { elegido.value = 0; });
const fichero = computed(() => props.files[elegido.value] ?? null);
const baseName = (name) => String(name ?? '').split('/').pop();
const dirName = (name) => String(name ?? '').split('/').slice(0, -1).join('/');
const ICONO = { added: 'pi pi-file-plus', deleted: 'pi pi-trash', renamed: 'pi pi-arrow-right-arrow-left', model: 'pi pi-sitemap' };
</script>

<template>
  <div class="cambios">
    <ul class="cambios__lista">
      <li v-for="(f, i) in files" :key="f.name">
        <button type="button" class="fichero" :class="{ 'fichero--activo': elegido === i }" :title="f.name" @click="elegido = i">
          <i :class="ICONO[f.status] ?? 'pi pi-file-edit'" class="fichero__icono" aria-hidden="true"></i>
          <!-- the file's name first (a long path would hide it), its folder after it -->
          <span class="fichero__ruta"><span class="fichero__nombre">{{ baseName(f.name) }}</span> <span class="fichero__dir">{{ dirName(f.name) }}</span></span>
          <span class="mas">+{{ f.additions ?? 0 }}</span>
          <span class="menos">−{{ f.deletions ?? 0 }}</span>
        </button>
      </li>
      <li v-if="total > files.length" class="cambios__mas">{{ t('labels.agents_more_files', { n: total - files.length }, total - files.length) }}</li>
    </ul>
    <div v-if="fichero" class="cambios__diff">
      <div class="cambios__diffcab ident">{{ fichero.name }}</div>
      <div v-if="fichero.patch" class="cambios__scroll"><PatchView :patch="fichero.patch" /></div>
      <p v-else class="cambios__sin">
        {{ t('labels.agents_diff_on_mr') }}
        <a v-if="mergeRequest?.webUrl" :href="mergeRequest.webUrl" target="_blank" rel="noopener">!{{ mergeRequest.number }}</a>
      </p>
    </div>
  </div>
</template>

<style scoped>
.cambios {
  display: grid;
  grid-template-columns: minmax(180px, 240px) minmax(0, 1fr);
  gap: 10px;
  align-items: start;
}

@media (max-width: 1100px) {
  .cambios {
    grid-template-columns: minmax(0, 1fr);
  }
}

.cambios__lista {
  position: sticky;
  top: 0;
  margin: 0;
  padding: 0;
  list-style: none;
  border: 1px solid var(--p-content-border-color);
  border-radius: 6px;
  background: var(--p-content-background);
}

.cambios__mas {
  padding: 6px 10px;
  font-size: 11.5px;
  color: var(--p-text-muted-color);
}

.fichero {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 6px 10px;
  border: 0;
  border-top: 1px solid var(--p-content-hover-background);
  background: transparent;
  font: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}

.cambios__lista li:first-child .fichero {
  border-top: 0;
}

.fichero:hover {
  background: var(--hover-veil);
}

.fichero--activo {
  background: var(--p-agent-highlight-soft);
}

.fichero__icono {
  font-size: 11px;
  color: var(--p-text-muted-color);
}

.fichero__ruta {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--p-text-color);
}

.fichero__nombre {
  font-weight: 500;
}

.fichero__dir {
  font-size: 11px;
  color: var(--p-text-muted-color);
}

.mas {
  color: var(--status-ok);
  font-variant-numeric: tabular-nums;
}

.menos {
  color: var(--status-bad);
  font-variant-numeric: tabular-nums;
}

.cambios__diff {
  min-width: 0;
  border: 1px solid var(--p-content-border-color);
  border-radius: 6px;
  background: var(--p-content-background);
}

.cambios__diffcab {
  padding: 7px 10px;
  border-bottom: 1px solid var(--p-content-border-color);
  font-size: 11.5px;
  color: var(--p-text-secondary-color);
}

.cambios__scroll {
  overflow-x: auto;
}

.cambios__sin {
  margin: 0;
  padding: 12px;
  font-size: 12.5px;
  color: var(--p-text-muted-color);
}

.cambios__sin a {
  color: var(--p-agent-color);
}
</style>
