<template>
  <div class="uvla-root">

    <!-- ── Tabs ───────────────────────────────────────────────────────────────── -->
    <Tabs v-model:value="internalActiveTab" class="uvla-tabs">
      <div class="uvla-tabbar">
      <TabList class="uvla-tabbar__tabs">
        <Tab
          value="model information"
          :disabled="modelInvalid === 'yes' || loading || metricsLoadingTabs"
        >
          {{ $t('labels.model_information') }}
        </Tab>
        <Tab
          value="features"
          :disabled="modelInvalid === 'yes' || loading || metricsLoadingTabs"
        >
          {{ $t('labels.features_tab') }}
        </Tab>
        <Tab
          value="relations"
          :disabled="modelInvalid === 'yes' || loading || metricsLoadingTabs"
        >{{ $t('labels.tab_relations') }}</Tab>
      </TabList>
      <div v-if="$slots.actions" class="uvla-tabbar__actions"><slot name="actions" /></div>
      </div>

      <!-- ── Tab panels ─────────────────────────────────────────────────────────── -->
      <TabPanels class="uvla-panels">

        <!-- ── Model information ──────────────────────────────────────────────── -->
        <TabPanel value="model information" class="uvla-scroll fm-info-panel">
          <!-- Carga: mismos huecos que el contenido real, en gris -->
          <div v-if="loading" class="fm-info-layout">
            <div class="ops-metric-card">
              <div class="ops-metric-card__label-wrap ops-metric-card__label-wrap--gap-md">
                <Skeleton width="122px" height="12px" />
              </div>
              <div class="fm-dist-inner">
                <Skeleton shape="circle" size="120px" />
                <div class="fm-legend">
                  <Skeleton v-for="n in 3" :key="`sk-legend-${n}`" width="160px" height="11px" />
                </div>
              </div>
            </div>

            <div class="fm-kpi-row">
              <Skeleton v-for="n in 4" :key="`sk-kpi-${n}`" height="58px" />
            </div>

            <div v-for="n in 2" :key="`sk-chips-${n}`" class="ops-metric-card">
              <div class="ops-metric-card__label-wrap ops-metric-card__label-wrap--gap-sm">
                <Skeleton width="104px" height="12px" />
              </div>
              <div class="fm-chip-section__chips">
                <Skeleton v-for="c in 6" :key="`sk-chip-${n}-${c}`" width="64px" height="22px" />
              </div>
            </div>
          </div>

          <div v-else-if="modelInvalid === 'no'" class="uvla-info" :class="{ 'uvla-info--compact': compact }">

            <!-- The report: is the model sound, what it is made of, what to look at -->
            <section class="uvla-report">
              <header class="uvla-report__head">
                <h3 class="uvla-report__verdict" :class="`uvla-report__verdict--${satisfiableState}`">
                  <i class="pi" :class="satisfiableState === 'yes' ? 'pi-check-circle' : satisfiableState === 'no' ? 'pi-times-circle' : 'pi-minus-circle'" aria-hidden="true"></i>
                  {{ satisfiableState === 'yes' ? $t('labels.satisfiable') : satisfiableState === 'no' ? $t('labels.unsatisfiable') : $t('labels.not_checked') }}
                </h3>
                <div v-if="!compact" class="uvla-solver" role="group" aria-label="Solver">
                  <button v-for="mode in ['SAT', 'BDD']" :key="mode" type="button" :class="{ 'uvla-solver--on': metricModes2.satisfiable === mode }" :aria-pressed="metricModes2.satisfiable === mode" :disabled="internalMetricLoading.satisfiable || internalMetricLoading.deadFeatures" @click="setSolver(mode)">{{ mode }}</button>
                </div>
                <button v-if="issueCount" type="button" class="uvla-report__review" @click="$refs.flags?.scrollIntoView({ behavior: 'smooth', block: 'start' })">
                  {{ $t('labels.issues_n', { n: issueCount }) }} <i class="pi pi-angle-right" aria-hidden="true"></i>
                </button>
              </header>

              <p class="uvla-report__facts">
                <span><strong>{{ totalFeaturesCount }}</strong> {{ $t('labels.features') }}</span>
                <span><strong>{{ internalFlamapyResults.maxDepth ?? '—' }}</strong> {{ $t('labels.report_levels') }}</span>
                <span><strong>{{ internalFlamapyResults.coreFeatures?.length ?? 0 }}</strong> {{ $t('labels.report_core') }}</span>
                <span v-if="internalFlamapyResults.estimatedConfigurations != null"><strong :title="String(internalFlamapyResults.estimatedConfigurations)">{{ compactNumber(internalFlamapyResults.estimatedConfigurations) }}</strong> {{ $t('labels.report_configs') }}</span>
              </p>

              <div class="uvla-bar" role="img" :aria-label="chartLegend.map((l) => `${l.label} ${l.count}`).join(', ')">
                <span v-for="item in chartLegend" :key="item.label" class="uvla-bar__part" :style="{ flexGrow: item.count, background: item.color }" :title="`${item.label}: ${item.count}`" />
              </div>
              <ul class="uvla-legend">
                <li v-for="item in chartLegend" :key="item.label"><span class="uvla-legend__dot" :style="{ background: item.color }"></span>{{ item.label }} <b>{{ item.count }}</b></li>
              </ul>

              <component :is="compact ? 'details' : 'div'" class="uvla-more"><summary v-if="compact">{{ $t('labels.more_metrics') }}</summary>
              <dl class="uvla-figures">
                <div v-for="k in figures" :key="k.id">
                  <dt>{{ k.label }} <i v-if="k.hint" class="pi pi-info-circle uvla-info-icon" v-tooltip="k.hint" aria-hidden="true"></i></dt>
                  <dd><Skeleton v-if="k.pending" width="2.5em" height="1em" /><template v-else>{{ k.value }}</template></dd>
                </div>
              </dl>
              </component>

              <ul v-if="issuesKnown" ref="flags" class="uvla-flags">
                <li v-for="issue in issues.filter((i) => (i.names.length || i.always) && (!compact || i.tone !== 'info'))" :key="issue.id" :class="issue.names.length ? `uvla-flags--${issue.tone}` : 'uvla-flags--ok'">
                  <i class="pi" :class="issue.names.length ? (issue.tone === 'info' ? 'pi-info-circle' : 'pi-exclamation-triangle') : 'pi-check'" aria-hidden="true"></i>
                  <span class="uvla-flags__text"><b>{{ issue.names.length }}</b> {{ issue.label }}</span>
                  <span v-if="issue.names.length" class="uvla-flags__names">
                    <button v-for="f in issue.names.slice(0, 10)" :key="f" type="button" :title="$t('labels.show_in_diagram')" @click="$emit('reveal', f)">{{ f }}</button>
                    <span v-if="issue.names.length > 10">+{{ issue.names.length - 10 }}</span>
                  </span>
                </li>
              </ul>
            </section>

            <!-- Atomic sets: features that are always selected together -->
            <details v-if="atomicSetsShown.length" class="uvla-section">
              <summary>
                <i class="pi pi-link uvla-section__icon" style="color: var(--p-primary-color)" aria-hidden="true"></i>
                <span class="uvla-section__title">{{ $t('labels.atomic_sets') }}</span>
                <Badge severity="secondary" :value="atomicSetsShown.length" />
                <i class="pi pi-chevron-down uvla-section__chevron" aria-hidden="true"></i>
              </summary>
              <div v-for="(set, i) in atomicSetsShown" :key="`atomic-${i}`" class="uvla-chips">
                <Tag v-for="f in set" :key="f" class="uvla-chip uvla-chip--primary uvla-chip--link" role="button" tabindex="0" :title="$t('labels.show_in_diagram')" @click="$emit('reveal', f)" @keydown.enter="$emit('reveal', f)">{{ f }}</Tag>
              </div>
            </details>

            <!-- Every chart in one frame, a click on a part opens the features in it -->
            <ChartsView :results="internalFlamapyResults" :uvl="fileContent" :owners="owners" :usage="usage" :history="history" :compact="compact" @reveal="$emit('reveal', $event)" @need-history="loadHistory(lineId)" />

            <!-- Configurations: how big they are, which features are likely, and one of them to keep as a product -->
            <details class="uvla-configs" :open="!compact">
              <summary class="uvla-configs__title"><i class="pi pi-sliders-h" aria-hidden="true"></i> {{ $t('labels.configurations') }}</summary>

              <div class="uvla-configs__grid">
                <div class="uvla-configs__panel">
                  <h4>{{ $t('labels.config_distribution') }} <i class="pi pi-info-circle uvla-info-icon" v-tooltip="$t('labels.tooltip_config_distribution')" aria-hidden="true"></i></h4>
                  <Skeleton v-if="internalBddLoading && !internalFlamapyResults.configDistribution" height="9rem" />
                  <ColumnChart
                    v-else-if="configChartItems.length"
                    plain
                    title=""
                    :items="configChartItems"
                    :unit="$t('labels.configurations')"
                    :label-heading="$t('labels.features')"
                    :table-label="$t('labels.table_view')"
                    color="var(--chart-2)"
                    :format="compactNumber"
                  />
                  <p v-else class="uvla-empty">{{ $t('labels.none') }}</p>
                </div>

                <div class="uvla-configs__panel">
                  <h4>{{ $t('labels.feature_inclusion_prob') }} <i class="pi pi-info-circle uvla-info-icon" v-tooltip="$t('labels.tooltip_feature_inclusion_prob')" aria-hidden="true"></i></h4>
                  <div class="uvla-views uvla-views--small" role="group">
                    <button type="button" :class="{ 'uvla-views--on': sortOrder === 'desc' }" :aria-pressed="sortOrder === 'desc'" @click="sortOrder = 'desc'">{{ $t('labels.sort_descending') }}</button>
                    <button type="button" :class="{ 'uvla-views--on': sortOrder === 'asc' }" :aria-pressed="sortOrder === 'asc'" @click="sortOrder = 'asc'">{{ $t('labels.sort_ascending') }}</button>
                  </div>
                  <Skeleton v-if="internalBddLoading && !internalFlamapyResults.featureInclusionProb" height="9rem" />
                  <BarList v-else :rows="probabilityRows" :limit="10" :more-label="$t('labels.show_more')" @select="$emit('reveal', $event)" />
                </div>
              </div>

              <div class="uvla-configs__pick">
                <FloatLabel variant="on" class="ops-config-picker__select">
                  <PrimeSelect id="ops-config-select" v-model="selectedConfig" :options="configOptions" option-value="value" option-label="label" :disabled="!internalFlamapyResults.configurations?.length" class="ops-config-picker__control" />
                  <label for="ops-config-select">{{ $t('labels.select_config') }}</label>
                </FloatLabel>
                <PrimeButton :label="$t('labels.save_config')" :disabled="!selectedConfiguration" @click="showModal = true" />
                <ProductCreationModal v-if="showModal" :visible="showModal" :configurations="selectedConfiguration" @close="showModal = false" @product-created="handleProductCreated" />
              </div>
              <details v-if="selectedConfiguration" class="uvla-section">
                <summary>
                  <i class="pi pi-list uvla-section__icon" style="color: var(--p-primary-color)" aria-hidden="true"></i>
                  <span class="uvla-section__title">{{ $t('labels.config_details') }}</span>
                  <Badge severity="secondary" :value="Object.keys(selectedConfiguration).length" />
                  <i class="pi pi-chevron-down uvla-section__chevron" aria-hidden="true"></i>
                </summary>
                <div class="uvla-chips">
                  <Tag v-for="(value, feature) in selectedConfiguration" :key="feature" class="uvla-chip uvla-chip--link" :class="internalFlamapyResults.coreFeatures?.includes(feature) ? 'uvla-chip--primary' : ''" role="button" tabindex="0" :title="$t('labels.show_in_diagram')" @click="$emit('reveal', feature)" @keydown.enter="$emit('reveal', feature)">{{ feature }}</Tag>
                </div>
              </details>
            </details>

          </div>

          <div v-else class="uvla-unavailable">
            <i class="pi pi-info-circle" style="font-size: 32px; color: var(--text-muted)" aria-hidden="true"></i>
            <span>{{ unavailable ? $t('error_messages.analysis_unavailable') : $t('labels.information_not_available') }}</span>
          </div>
        </TabPanel>

        <!-- ── Operations ─────────────────────────────────────────────────────── -->
        <!-- ── Features: one table of every feature and what was found of it ───── -->
        <!-- ── Relations: to products, modules, constraints and configurations ──── -->
        <TabPanel value="relations" class="uvla-scroll">
          <RelationsView v-if="modelInvalid === 'no'" :results="internalFlamapyResults" :uvl="fileContent" :owners="owners" :usage="usage" :compact="compact" @reveal="$emit('reveal', $event)" />
          <div v-else class="uvla-unavailable">
            <i class="pi pi-info-circle" style="font-size: 32px; color: var(--text-muted)" aria-hidden="true"></i>
            <span>{{ unavailable ? $t('error_messages.analysis_unavailable') : $t('labels.information_not_available') }}</span>
          </div>
        </TabPanel>

        <TabPanel value="features" class="uvla-scroll">
          <div v-if="modelInvalid === 'no'" class="uvla-features">
            <div class="uvla-views" role="group" :aria-label="$t('labels.features_tab')">
              <button type="button" :class="{ 'uvla-views--on': featuresView === 'map' }" :aria-pressed="featuresView === 'map'" @click="featuresView = 'map'"><i class="pi pi-objects-column" aria-hidden="true"></i> {{ $t('labels.view_map') }}</button>
              <button type="button" :class="{ 'uvla-views--on': featuresView === 'outline' }" :aria-pressed="featuresView === 'outline'" @click="featuresView = 'outline'"><i class="pi pi-list" aria-hidden="true"></i> {{ $t('labels.view_outline') }}</button>
              <button type="button" :class="{ 'uvla-views--on': featuresView === 'table' }" :aria-pressed="featuresView === 'table'" @click="featuresView = 'table'"><i class="pi pi-table" aria-hidden="true"></i> {{ $t('labels.view_table') }}</button>
            </div>
            <TreeMap v-if="featuresView === 'map'" :tree="featureTreeData" :index="featIndex" :products="usage.products" @reveal="$emit('reveal', $event)" />
            <FeatureOutline v-else-if="featuresView === 'outline'" :tree="featureTreeData" :index="featIndex" @reveal="$emit('reveal', $event)" />
            <FeaturesTable v-else :results="internalFlamapyResults" :uvl="fileContent" :owners="owners" :usage="usage" @reveal="$emit('reveal', $event)" />
          </div>
          <div v-else class="uvla-unavailable">
            <i class="pi pi-info-circle" style="font-size: 32px; color: var(--text-muted)" aria-hidden="true"></i>
            <span>{{ unavailable ? $t('error_messages.analysis_unavailable') : $t('labels.information_not_available') }}</span>
          </div>
        </TabPanel>



      </TabPanels>
    </Tabs>
  </div>
</template>

<script>
import ProductCreationModal from 'components/product/ProductCreationModal.vue';
import FeaturesTable from './FeaturesTable.vue';
import ChartsView from './ChartsView.vue';
import TreeMap from './TreeMap.vue';
import FeatureOutline from './FeatureOutline.vue';
import RelationsView from './RelationsView.vue';
import BarList from './BarList.vue';
import ColumnChart from './ColumnChart.vue';
import { featureIndex, featureTree, modelStats } from './modelStats';
import { analysisFor, loadHistory } from './analysisStore';
import { isDarkState } from 'src/composables/useTheme';

import Skeleton from 'primevue/skeleton';
import Tag from 'primevue/tag';
import Badge from 'primevue/badge';
import ProgressBar from 'primevue/progressbar';
import Button from 'primevue/button';
import ButtonGroup from 'primevue/buttongroup';
import Select from 'primevue/select';
import ToggleSwitch from 'primevue/toggleswitch';
import FloatLabel from 'primevue/floatlabel';
import Tabs from 'primevue/tabs';
import TabList from 'primevue/tablist';
import Tab from 'primevue/tab';
import TabPanels from 'primevue/tabpanels';
import TabPanel from 'primevue/tabpanel';
import Accordion from 'primevue/accordion';
import AccordionPanel from 'primevue/accordionpanel';
import AccordionHeader from 'primevue/accordionheader';
import AccordionContent from 'primevue/accordioncontent';
import Divider from 'primevue/divider';
import PrimeTooltip from 'primevue/tooltip';

export default {
  name: 'UVLAnalysis',
  components: {
    ProductCreationModal, FeaturesTable, ChartsView, TreeMap, FeatureOutline, RelationsView, BarList, ColumnChart,
    Skeleton, Tag, Badge, ProgressBar,
    PrimeButton: Button, ButtonGroup, PrimeSelect: Select, ToggleSwitch, FloatLabel,
    Tabs, TabList, Tab, TabPanels, TabPanel,
    Accordion, AccordionPanel, AccordionHeader, AccordionContent,
    Divider,
  },
  directives: { tooltip: PrimeTooltip },
  props: {
    flamapyResults:  { type: Object,  default: () => ({}) },
    mode:            { type: String,  default: 'BDD' },
    modeTabs:        { type: String,  default: 'BDD' },
    activeTab:       { type: String,  default: 'model information' },
    modelInvalid:    { type: String,  default: 'init' },
    // the analysis service could not be reached: the model was not judged (it is not "invalid")
    unavailable:     { type: Boolean, default: false },
    readOnly:        { type: Boolean, default: false },
    loading:         { type: Boolean, default: false },
    metricsLoading:  { type: Boolean, default: false },
    bddLoading:      { type: Boolean, default: false },
    isMobile:        { type: Boolean, default: false },
    fileContent:     { type: String,  default: '' },
    // who declares each feature (a module, or `spl`), and how many products choose each: what the map can be coloured by
    owners:          { type: Object,  default: () => ({}) },
    usage:           { type: Object,  default: () => ({ products: 0, features: {} }) },
    lineId:          { type: String,  default: '' },
    // the drawer beside the editor, not the large view: less on the page, and smaller
    compact:         { type: Boolean, default: false },
    metricLoading:   { type: Object,  default: () => ({ satisfiable: false, deadFeatures: false }) },
  },
  data() {
    return {
      internalActiveTab: this.activeTab,
      internalFlamapyResults: this.flamapyResults,
      internalMode: this.mode,
      internalModeTabs: this.modeTabs,
      selectedConfig: 0,
      // the map needs room: beside the editor the outline is what opens
      featuresView: this.compact ? 'outline' : 'map',
      showModal: false,
      isMobileTabs: this.isMobile,
      metricsLoadingTabs: this.metricsLoading,
      internalBddLoading: this.bddLoading,
      sortOrder: 'desc',
      sortOrderDist: 'features',
      showOnlyNonZero: true,
      metricModes2: { satisfiable: 'SAT', deadFeatures: 'SAT' },
      internalMetricLoading: { ...this.metricLoading },
    };
  },
  watch: {
    activeTab(v) { this.internalActiveTab = v; },
    flamapyResults: { deep: true, handler(v) { this.internalFlamapyResults = v; } },
    mode(v) { this.internalMode = v; },
    modeTabs(v) { this.internalModeTabs = v; },
    metricsLoading(v) { this.metricsLoadingTabs = v; },
    bddLoading(v) { this.internalBddLoading = v; },
    metricLoading: { deep: true, handler(v) { this.internalMetricLoading = { ...v }; } },
  },
  computed: {
    // the line's versions, when it has an id to ask by
    history() {
      return this.lineId ? analysisFor(this.lineId).history : null;
    },
    // satisfiable: 'yes' | 'no' | 'unknown' (the solver has not said yet)
    satisfiableState() {
      const sat = this.internalFlamapyResults.satisfiable;
      return sat === true ? 'yes' : sat === false ? 'no' : 'unknown';
    },
    // dead and false optional features: the things in a model that are almost always mistakes
    issueCount() {
      return (this.internalFlamapyResults.deadFeatures?.length ?? 0) + (this.internalFlamapyResults.falseOptionalFeatures?.length ?? 0);
    },
    issuesKnown() {
      return Array.isArray(this.internalFlamapyResults.deadFeatures) && Array.isArray(this.internalFlamapyResults.falseOptionalFeatures);
    },
    // the figures that are not in the lead sentence: the ones to read down a list
    figures() {
      return this.kpis.filter((k) => !['features', 'core', 'leaf', 'depth', 'configs'].includes(k.id));
    },
    kpis() {
      const r = this.internalFlamapyResults;
      const bddPending = this.internalBddLoading;
      const num = (n) => (n === undefined || n === null ? '—' : n);
      return [
        { id: 'features', label: this.$t('labels.features'), value: this.totalFeaturesCount },
        { id: 'core', label: this.$t('labels.core'), value: r.coreFeatures?.length ?? 0, hint: this.$t('labels.tooltip_core_features') },
        { id: 'leaf', label: this.$t('labels.leaf'), value: r.leafNumber ?? r.leafFeatures?.length ?? 0, hint: this.$t('labels.tooltip_leaf_features') },
        { id: 'depth', label: this.$t('labels.max_depth'), value: num(r.maxDepth), hint: this.$t('labels.tooltip_max_depth') },
        { id: 'branching', label: this.$t('labels.avg_branching_factor'), value: r.averageBranchingFactor?.toFixed(2) ?? '—', hint: this.$t('labels.tooltip_avg_branching_factor') },
        { id: 'homogeneity', label: this.$t('labels.homogeneity'), value: r.homogeneity?.toFixed(3) ?? '—', pending: bddPending && r.homogeneity == null, hint: this.$t('labels.tooltip_homogeneity') },
        { id: 'variability', label: this.$t('labels.variability'), value: r.variability ? `${r.variability[0]?.toFixed(2)}–${r.variability[1]?.toFixed(2)}` : '—', pending: bddPending && !r.variability, hint: this.$t('labels.tooltip_variability') },
        ...(this.shape.features ? [
          { id: 'abstract', label: this.$t('labels.stat_abstract'), value: this.shape.abstract },
          { id: 'constraints', label: this.$t('labels.stat_constraints'), value: this.shape.constraints },
          { id: 'maxChildren', label: this.$t('labels.stat_max_children'), value: this.shape.maxChildren },
          { id: 'groups', label: this.$t('labels.stat_groups'), value: Object.values(this.shape.groups).reduce((a, b) => a + b, 0) },
        ] : []),
        { id: 'valid', label: this.$t('labels.valid_configs'), value: this.compactNumber(r.configsNumber), pending: this.configsPending, hint: this.$t('labels.tooltip_valid_configs') },
        { id: 'configs', label: this.$t('labels.estimated_configurations'), value: this.compactNumber(r.estimatedConfigurations), full: r.estimatedConfigurations },
      ];
    },
    featureTreeData() {
      return featureTree(this.fileContent);
    },
    featIndex() {
      return featureIndex(this.fileContent, this.internalFlamapyResults, { owners: this.owners, usage: this.usage });
    },
    issues() {
      const r = this.internalFlamapyResults;
      return [
        { id: 'dead', label: this.$t('labels.dead_features'), names: r.deadFeatures ?? [], tone: 'bad', always: true },
        { id: 'falseOptional', label: this.$t('labels.false_optional_features'), names: r.falseOptionalFeatures ?? [], tone: 'warn', always: true },
        { id: 'variant', label: this.$t('labels.variant_features'), names: r.variantFeatures ?? [], tone: 'info' },
        { id: 'unique', label: this.$t('labels.unique_features'), names: r.uniqueFeatures ?? [], tone: 'info' },
      ];
    },
    // the sizes of configurations as columns, in order (the solver tab's chart)
    configChartItems() {
      return this.filteredConfigDistribution.slice().sort((a, b) => a.index - b.index).map((e) => ({ label: String(e.index), value: e.count, note: `${e.index} ${this.$t('labels.features')}` }));
    },
    probabilityRows() {
      return Object.entries(this.sortedFeatureInclusionProb).filter(([, p]) => p != null).map(([label, p]) => ({ label, value: p, text: `${(p * 100).toFixed(0)}%` }));
    },
    // figures read from the UVL text itself
    shape() {
      return modelStats(this.fileContent);
    },
    // the sets of features that go together (flamapy gives lists of names; a set of one says nothing)
    atomicSetsShown() {
      const sets = this.internalFlamapyResults.atomicSets
      return Array.isArray(sets) ? sets.filter((set) => Array.isArray(set) && set.length > 1) : []
    },
    configsPending() {
      return this.loading || (this.internalBddLoading && this.internalFlamapyResults.configurations == null);
    },
    totalFeaturesCount() {
      const n = Object.keys(this.internalFlamapyResults.featureInclusionProb || {}).length;
      return n > 0 ? n : (this.internalFlamapyResults.coreFeatures?.length ?? 0) + (this.internalFlamapyResults.leafFeatures?.length ?? 0);
    },
    leafOnlyCount() {
      const core = this.internalFlamapyResults.coreFeatures || [];
      const leaf = this.internalFlamapyResults.leafFeatures || [];
      return leaf.filter(f => !core.includes(f)).length;
    },
    branchCount() {
      return Math.max(0, this.totalFeaturesCount - (this.internalFlamapyResults.coreFeatures?.length ?? 0) - this.leafOnlyCount);
    },
    chartTheme() {
      void isDarkState.value;
      const styles = getComputedStyle(document.documentElement);
      const read = (name) => styles.getPropertyValue(name).trim();
      return {
        chart1: read('--chart-1'),
        chart3: read('--chart-3'),
        chart2: read('--chart-2'),
        surface: read('--p-content-background'),
      };
    },
    chartLegend() {
      return [
        { label: this.$t('labels.core'), color: this.chartTheme.chart1, count: this.internalFlamapyResults.coreFeatures?.length ?? 0 },
        { label: this.$t('labels.leaf'), color: this.chartTheme.chart3, count: this.leafOnlyCount },
        { label: 'Branch', color: this.chartTheme.chart2, count: this.branchCount },
      ];
    },
    configOptions() {
      return (this.internalFlamapyResults.configurations || []).map((_, i) => ({ label: `${this.$t('labels.configuration')} ${i + 1}`, value: i }));
    },
    selectedConfiguration() {
      if (!this.internalFlamapyResults.configurations || this.selectedConfig === null) return null;
      return this.internalFlamapyResults.configurations[this.selectedConfig];
    },
    sortedFeatureInclusionProb() {
      const entries = Object.entries(this.internalFlamapyResults.featureInclusionProb || {});
      entries.sort((a, b) => this.sortOrder === 'desc' ? b[1] - a[1] : a[1] - b[1]);
      return Object.fromEntries(entries);
    },
    filteredConfigDistribution() {
      let e = (this.internalFlamapyResults.configDistribution || []).map((count, index) => ({ index, count }));
      if (this.showOnlyNonZero) e = e.filter(x => x.count > 0);
      if (this.sortOrderDist === 'asc') e.sort((a, b) => a.count - b.count);
      else if (this.sortOrderDist === 'desc') e.sort((a, b) => b.count - a.count);
      else e.sort((a, b) => a.index - b.index);
      return e;
    },
  },
  methods: {
    // the satisfiability and the dead features are asked of the same solver
    setSolver(mode) {
      this.onMetricButtonClick('satisfiable', mode);
      this.onMetricButtonClick('deadFeatures', mode);
    },
    // a number that can have a dozen digits, as a person reads it: 1.1T
    compactNumber(n) {
      if (n === undefined || n === null) return '—';
      return new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 2 }).format(n);
    },
    onMetricButtonClick(metric, mode) {
      if (this.metricModes2[metric] === mode) return;
      this.metricModes2[metric] = mode;
      this.$emit('metric-mode-changed', { metric, mode });
    },
    handleProductCreated() { this.showModal = false; },
  }
};
</script>

<style scoped lang="scss">
// ─── Root ─────────────────────────────────────────────────────────────────────
.uvla-root {
  background: var(--card-bg);
  border-left: 1px solid var(--card-border);
  height: 100%;
  overflow: hidden;

  display: flex;
  flex-direction: column;
  flex-wrap: nowrap;
}

// ─── Panel header ─────────────────────────────────────────────────────────────
.uvla-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 14px;
  border-bottom: 1px solid var(--card-border);
  background: var(--surface-alt);

  &__left {
    display: flex;
    align-items: center;
    gap: 7px;
  }

  &__title {
    font-size: 0.8125rem;
    font-weight: 600;
    color: var(--text-heading);
  }

  &__right {
    display: flex;
    align-items: center;
  }

  &__badge { margin-left: 4px; }

  &__loading {
    display: flex;
    align-items: center;
    gap: 4px;     font-size: 0.75rem;
    color: var(--text-muted);
  }
}

.uvla-sk-editor {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px 16px;
}

// ─── Tabs ─────────────────────────────────────────────────────────────────────
.uvla-tabbar {
  display: flex;
  align-items: center;
  gap: 12px;
  padding-right: 12px;
  background: var(--card-bg);
  border-bottom: 1px solid var(--p-content-border-color);

  &__tabs { flex: 1; min-width: 0; }
  &__actions { flex-shrink: 0; display: flex; align-items: center; gap: 8px; }

  :deep(.p-tablist) { border-bottom: 0; }
}

.uvla-section-title {
  margin: 18px 0 8px;
  font-size: 0.6875rem;
  font-weight: 700;
  letter-spacing: 0.07em;
  text-transform: uppercase;
  color: var(--p-text-muted-color);

  &--first { margin-top: 0; }
}

.uvla-tabs {
  background: var(--card-bg);

  flex: 10000 1 0%;
  display: flex;
  flex-direction: column;
  flex-wrap: nowrap;

  :deep(.p-tablist-tab-list) {
    background: var(--card-bg);
  }

  :deep(.p-tab) {
    padding: 0 0.6rem;
    min-height: 38px;
    font-size: 0.8125rem;
  }
}

// ─── Scrollable panel ─────────────────────────────────────────────────────────
.uvla-panels {
  flex: 1;   min-width: 0;
  overflow: hidden;
  background: var(--card-bg);

  :deep(.p-tabpanels) {
    height: 100%;
    padding: 0;
  }

  // each tab panel is what scrolls: its own box is as tall as the space there is, and what does not fit goes by under a mouse wheel
  :deep(.p-tabpanel) {
    height: 100%;
    min-width: 0;
    min-height: 0;
    overflow-y: auto;
    padding: 14px;
  }
}

.uvla-scroll {
  overflow-y: auto;
  height: 100%;
  padding: 14px;
}


// ─── Scroll chain: every level may be smaller than its content, so the panel is what scrolls ──
.uvla-tabs { min-height: 0; }
.uvla-panels { min-height: 0; }
.uvla-root { min-height: 0; }

// ─── Model information: a report, not a grid of tiles ─────────────────────────
.uvla-info {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

.uvla-report {
  display: flex;
  flex-direction: column;
  gap: 0.9rem;

  &__head { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; }

  &__verdict {
    display: flex;
    align-items: center;
    gap: 0.45em;
    margin: 0;
    font-size: 1.125rem;
    font-weight: 600;

    &--yes .pi { color: var(--status-ok); }
    &--no .pi { color: var(--status-bad); }
    &--unknown { color: var(--p-text-muted-color); }
  }

  &__review {
    display: inline-flex;
    align-items: center;
    gap: 0.35em;
    padding: 0;
    border: 0;
    background: none;
    color: var(--status-warn);
    font: inherit;
    font-size: 0.8125rem;
    font-weight: 600;
    cursor: pointer;

    &:hover { text-decoration: underline; }
    &:focus-visible { outline: 2px solid var(--p-primary-color); outline-offset: 2px; }
  }

  // the facts as one line of figures with their words: the numbers are what the eye goes to, so they are what is large
  &__facts {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.35rem 1.5rem;
    margin: 0;
    font-size: 0.875rem;
    color: var(--p-text-muted-color);

    strong {
      margin-inline-end: 0.25em;
      font-family: var(--font-mono);
      font-size: 1.75rem;
      font-weight: 500;
      line-height: 1;
      font-variant-numeric: tabular-nums;
      color: var(--p-text-color);
    }
  }
}

.uvla-bar {
  display: flex;
  gap: 2px;
  overflow: hidden;
  block-size: 0.5rem;
  border-radius: 999px;
  background: var(--p-content-hover-background);

  &__part { min-inline-size: 2px; }
}

.uvla-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem 1.25rem;
  margin: -0.4rem 0 0;
  padding: 0;
  list-style: none;
  font-size: 0.75rem;
  color: var(--p-text-muted-color);

  li { display: inline-flex; align-items: center; gap: 0.4em; }
  b { font-family: var(--font-mono); font-weight: 600; color: var(--p-text-color); font-variant-numeric: tabular-nums; }
  &__dot { inline-size: 0.5rem; block-size: 0.5rem; border-radius: 50%; }
}

// the rest of the figures: a ruled list, label on the left and value on the right
.uvla-figures {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 15rem), 1fr));
  column-gap: 2rem;
  margin: 0;

  > div {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 1rem;
    padding-block: 0.4rem;
    border-block-end: 1px solid var(--p-content-border-color);
  }

  dt { display: flex; align-items: center; gap: 0.35em; font-size: 0.8125rem; color: var(--p-text-muted-color); }
  dd { margin: 0; font-family: var(--font-mono); font-size: 0.875rem; font-variant-numeric: tabular-nums; }
}

// what to look at: a line each, marked by a rule on the left in the colour of what it is
.uvla-flags {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
  margin: 0;
  padding: 0;
  list-style: none;

  li {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.25rem 0.75rem;
    padding-inline-start: 0.75rem;
    border-inline-start: 3px solid var(--p-content-border-color);
    font-size: 0.8125rem;
  }

  .pi { align-self: center; font-size: 0.8rem; }
  b { font-family: var(--font-mono); font-variant-numeric: tabular-nums; }
  &__text { color: var(--p-text-color); }

  &--bad { border-inline-start-color: var(--status-bad); .pi { color: var(--status-bad); } }
  &--warn { border-inline-start-color: var(--status-warn); .pi { color: var(--status-warn); } }
  &--ok { color: var(--p-text-muted-color); .pi { color: var(--status-ok); } }

  &__names { display: inline-flex; flex-wrap: wrap; gap: 0.15rem 0.5rem; color: var(--p-text-muted-color); }
  &__names button { padding: 0; border: 0; background: none; color: var(--p-text-color); font: inherit; font-family: var(--font-mono); font-size: 0.75rem; cursor: pointer; &:hover { color: var(--p-primary-color); text-decoration: underline; } }
}

.uvla-section {
  border: 1px solid var(--p-content-border-color);
  border-radius: 0.6rem;

  summary {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.65rem 0.8rem;
    list-style: none;
    cursor: pointer;
    user-select: none;

    &::-webkit-details-marker { display: none; }
    &:focus-visible { outline: 2px solid var(--p-primary-color); outline-offset: -2px; border-radius: 0.6rem; }
  }

  &__title { flex: 1; font-size: 0.8125rem; font-weight: 600; }
  &__chevron { color: var(--p-text-muted-color); transition: transform 0.15s; }

  &[open] > summary { border-bottom: 1px solid var(--p-content-border-color); }
  &[open] .uvla-section__chevron { transform: rotate(180deg); }
}

.uvla-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem;
  padding: 0.7rem 0.8rem;

  & + & { padding-top: 0; }
}

.uvla-empty {
  margin: 0;
  padding: 0.7rem 0.8rem;
  color: var(--p-text-muted-color);
  font-size: 0.8125rem;
}

// ─── The solver choice, the info lines, and the configurations ────────────────
.uvla-solver {
  display: inline-flex;
  margin-inline-start: auto;
  border: 1px solid var(--p-content-border-color);
  border-radius: 999px;
  overflow: hidden;

  button { padding: 0.15em 0.75em; border: 0; background: none; color: var(--p-text-muted-color); font: inherit; font-size: 0.75rem; cursor: pointer; }
  button:disabled { opacity: 0.5; cursor: default; }
  .uvla-solver--on { color: var(--p-text-color); background: var(--p-content-hover-background); }
}

.uvla-flags--info { border-inline-start-color: var(--p-content-border-color); .pi { color: var(--p-text-muted-color); } }

.uvla-configs {
  display: flex;
  flex-direction: column;
  gap: 0.9rem;
  padding: 0.9rem;
  border: 1px solid var(--p-content-border-color);
  border-radius: 0.6rem;

  &__title { display: flex; align-items: center; gap: 0.45em; margin: 0; font-size: 0.875rem; font-weight: 600; cursor: pointer; list-style: none; &::-webkit-details-marker { display: none; } .pi { color: var(--p-primary-color); } }
  &__grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 20rem), 1fr)); gap: 1.25rem; }
  &__panel { display: flex; flex-direction: column; gap: 0.6rem; min-inline-size: 0; h4 { margin: 0; font-size: 0.8125rem; font-weight: 600; } }
  &__pick { display: flex; flex-wrap: wrap; align-items: center; gap: 0.75rem; }
}

// beside the editor there is little room: smaller figures, less between them, and what is not needed first is behind a button
.uvla-info--compact {
  gap: 0.75rem;

  .uvla-report { gap: 0.6rem; }
  .uvla-report__verdict { font-size: 1rem; }
  .uvla-report__facts { gap: 0.15rem 1rem; font-size: 0.75rem; strong { font-size: 1.25rem; } }
  .uvla-flags li { font-size: 0.75rem; }
  .uvla-configs { padding: 0.6rem 0.7rem; }
}
.uvla-more > summary { cursor: pointer; font-size: 0.8125rem; color: var(--p-primary-color); padding-block: 0.2rem; }
.uvla-configs > summary { padding: 0; }

.uvla-views--small { margin-block-end: 0; button { padding: 0.2em 0.8em; font-size: 0.75rem; } }

// ─── The switch between the map and the table ─────────────────────────────────
.uvla-features { display: flex; flex-direction: column; min-block-size: 100%; }

.uvla-views {
  align-self: flex-start;
  display: inline-flex;
  margin-block-end: 0.75rem;
  border: 1px solid var(--p-content-border-color);
  border-radius: 999px;
  overflow: hidden;

  button { display: inline-flex; align-items: center; gap: 0.4em; padding: 0.3em 1em; border: 0; background: none; color: var(--p-text-muted-color); font: inherit; font-size: 0.8125rem; cursor: pointer; }
  button:focus-visible { outline: 2px solid var(--p-primary-color); outline-offset: -2px; }
  .uvla-views--on { color: var(--p-text-color); background: var(--p-content-hover-background); }
}

// ─── Model information tab (the loading state) ────────────────────────────────
.fm-info-panel {
  padding-top: 20px !important;
}

.fm-info-layout {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

// Distribution card inner layout
.fm-dist-inner {
  display: flex;
  align-items: center;
  gap: 24px;
  flex-wrap: wrap;
}

// Donut chart wrapper (shared with chart component)
.fm-overview {
  &__chart-wrap {
    position: relative;
    width: 120px;
    height: 120px;
    flex-shrink: 0;
  }

  &__donut {
    width: 120px !important;
    height: 120px !important;
  }

  &__center {
    position: absolute;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    display: flex;
    flex-direction: column;
    align-items: center;
    pointer-events: none;
    text-align: center;
  }

  &__center-val {
    font-size: 1.1875rem;
    font-weight: 700;
    color: var(--text-heading);
    line-height: 1;
  }

  &__center-lbl {
    font-size: 0.5rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--text-muted);
    margin-top: 2px;
  }
}

// Legend (beside the donut)
.fm-legend {
  flex: 1;
  min-width: 120px;
  display: flex;
  flex-direction: column;
  gap: 6px;

  &__row {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 6px;
    border-radius: 6px;
    transition: background 0.1s;

    &:hover { background: var(--surface-alt); }
  }

  &__dot {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    flex-shrink: 0;
  }

  &__name {
    font-size: 0.875rem;
    color: var(--text-heading);
    font-weight: 500;
    flex: 1;
  }

  &__val {
    font-size: 0.875rem;
    font-weight: 700;
    color: var(--text-heading);
    min-width: 22px;
    text-align: right;
  }

  &__pct {
    font-size: 0.8125rem;
    color: var(--text-muted);
    min-width: 44px;
    text-align: right;
  }
}

// KPI tiles row
.fm-kpi-row {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(88px, 1fr));
  gap: 8px;
}

.fm-kpi-tile {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  padding: 12px 8px;
  background: var(--surface-alt);
  border: 1px solid var(--card-border);
  border-radius: 8px;
  text-align: center;

  &__val {
    font-size: 1.125rem;
    font-weight: 700;
    color: var(--text-heading);
    line-height: 1.1;

    &--sm { font-size: 0.8125rem; }
  }

  &__lbl {
    font-size: 0.5625rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--text-muted);
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 3px;
    line-height: 1.3;
  }
}

// KPI grid (used in Configurations tab)
.fm-kpi-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}

.fm-kpi {
  display: flex;
  flex-direction: column;
  gap: 1px;

  &__val {
    font-size: 0.9375rem;
    font-weight: 700;
    color: var(--text-heading);

    &--sm { font-size: 0.8125rem; }
  }

  &__lbl {
    font-size: 0.5625rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--text-muted);
    display: flex;
    align-items: center;
    gap: 3px;
  }
}

// Feature chip sections (shared)
.fm-chip-section {
  &__chips {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;

    &--spaced { margin-top: 4px; }
  }
}

.uvla-tab-icon { margin-right: 0.3em; }
.uvla-chip--link { cursor: pointer; }
.uvla-chip--link:hover, .uvla-chip--link:focus-visible { outline: 1px solid var(--p-primary-color); }
.uvla-panel--flush { padding: 0; }
.uvla-divider-sm { margin-bottom: 8px; }

.uvla-stack-sm {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

// ─── Estados/etiquetas (Tag/Badge forzados a tokens semánticos) ───────────────
.uvla-status-badge {
  font-weight: 600;

  &--ok    { background: var(--status-ok)          !important; color: var(--status-on-solid) !important; }
  &--bad   { background: var(--status-bad)         !important; color: var(--status-on-solid) !important; }
  &--none  { background: var(--status-neutral-solid) !important; color: var(--status-on-solid) !important; }
}

.uvla-count-badge {
  &--primary { background: var(--p-button-primary-background)  !important; color: var(--p-primary-contrast-color) !important; }
  &--leaf    { background: var(--p-leaf-color)      !important; color: var(--p-primary-contrast-color) !important; }
}

.uvla-chip {
  &--primary { background: var(--p-button-primary-background)   !important; color: var(--p-primary-contrast-color) !important; }
  &--leaf    { background: var(--p-leaf-color)       !important; color: var(--p-primary-contrast-color) !important; }
  &--bad     { background: var(--status-bad)         !important; color: var(--status-on-solid) !important; }
  &--none    { background: var(--status-neutral-solid) !important; color: var(--status-on-solid) !important; }
}

// ─── Operations tab metric cards ──────────────────────────────────────────────
.ops-metric-card {
  background: var(--surface-alt);
  border: 1px solid var(--card-border);
  border-radius: 8px;
  padding: 10px 12px;

  &--spaced { margin-bottom: 8px; }

  &__row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;

    &--top { align-items: flex-start; }
  }

  &__label-wrap {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;

    &--gap-sm { margin-bottom: 8px; }
    &--gap-md { margin-bottom: 16px; }
  }

  &__label {
    font-size: 0.875rem;
    font-weight: 600;
    color: var(--text-heading);
  }
}

.ops-solver-group {
  flex-shrink: 0;
}

.ops-toggle-btn {
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.3px;
  padding: 2px 10px !important;
  background: var(--surface-bg) !important;
  color: var(--text-muted) !important;
  border-color: var(--card-border) !important;

  &--active {
    background: var(--p-button-primary-background) !important;
    color: var(--p-primary-contrast-color) !important;
    border-color: var(--p-primary-color) !important;
  }
}

// Expansion items wrapped inside ops-metric-card
.ops-metric-card--expand {
  padding: 0;

  .ops-accordion {
    :deep(.p-accordionpanel) {
      border: none;
    }
  }
}

.ops-expansion-head--flush {
  :deep(.p-accordionheader) {
    padding: 10px 12px;
  }
}

.ops-expand-body {
  padding: 0 12px 12px;
  border-top: 1px solid var(--card-border);
}

.ops-expand-controls {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  padding: 8px 0;

  &--end { justify-content: flex-end; }
}

.ops-toggle-field {
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  font-size: 0.8125rem;
  color: var(--text-heading);
}

// Probability / distribution rows
.ops-prob-row {
  display: grid;
  grid-template-columns: 1fr 72px 80px;
  align-items: center;
  gap: 8px;
  padding: 3px 0;

  &__label {
    font-size: 0.8125rem;
    color: var(--text-heading);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  &__val {
    font-size: 0.8125rem;
    color: var(--text-muted);
    text-align: right;
    white-space: nowrap;
  }

  &__bar {
    height: 6px !important;
    border-radius: 3px;
  }
}

// Config picker row
.ops-config-picker {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;

  &__select {
    flex: 1;
    display: block;

    .ops-config-picker__control { width: 100%; }
  }
}

// Config feature list
.config-features-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.config-feature-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 4px 6px;
  border-radius: 6px;
  transition: background 0.1s;

  &:hover { background: var(--surface-alt); }

  &__name {
    font-size: 0.875rem;
    color: var(--text-heading);
    font-weight: 500;
  }

  &__badges {
    display: flex;
    gap: 4px;
    flex-shrink: 0;
  }
}

// ─── Unavailable state ────────────────────────────────────────────────────────
.uvla-unavailable {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 48px 16px;
  color: var(--text-muted);
  font-size: 0.875rem;
  text-align: center;
}

.uvla-info-icon {
  color: var(--text-muted);
  cursor: help;
}
</style>
