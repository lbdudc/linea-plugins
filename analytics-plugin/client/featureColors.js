// The colours of the feature views: one for each kind of group and one for each role, the same in the map, the outline, the table and the chart.
// They are the page's categorical tokens and its status colours, so they follow the theme.

export const GROUP_COLORS = {
  mandatory: 'var(--chart-1)',
  optional: 'var(--chart-2)',
  or: 'var(--chart-3)',
  alternative: 'var(--chart-4)',
  cardinality: 'var(--chart-5)',
}

// a role that is a problem is in a status colour; the rest are neutral or the page's primary
export const ROLE_COLORS = {
  dead: 'var(--status-bad)',
  falseOptional: 'var(--status-warn)',
  core: 'var(--p-primary-color)',
  variant: 'var(--chart-3)',
  unique: 'var(--chart-5)',
  leaf: 'var(--p-text-muted-color)',
}

/** The colour as a soft tint over the page, for a fill the text can sit on. */
export const tint = (color, percent) => `color-mix(in srgb, ${color} ${percent}%, var(--p-content-background))`

/** What a feature is first for the eye: a problem, then the core, then what else it is. */
export const mainRole = (roles = []) => ['dead', 'falseOptional', 'core', 'variant', 'unique', 'leaf'].find((r) => roles.includes(r))

// the colours of the modules: the page's categorical tokens in their fixed order, then the two more the charts use; a ninth module is "other"
const OWNER_SLOTS = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)', 'var(--gc-6, #008300)', 'var(--gc-7, #6250d6)']
export const OTHER_COLOR = 'var(--p-text-muted-color)'

/** A colour for each owner of a set of features, in the order of their names, so a module keeps its colour whatever else is on the page. */
export const ownerColors = (owners) => {
  const names = [...new Set(Object.values(owners ?? {}))].sort((a, b) => (a === 'spl' ? -1 : b === 'spl' ? 1 : a.localeCompare(b)))
  return Object.fromEntries(names.map((name, i) => [name, OWNER_SLOTS[i] ?? OTHER_COLOR]))
}
