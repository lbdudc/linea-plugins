
// a span of time in a few characters, the same in every language: < 1 m, 5 m, 3 h, 2 d
const span = (ms) => {
  const min = Math.floor(ms / 60000);
  if (min < 1) return '< 1 m';
  if (min < 60) return `${min} m`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h`;
  return `${Math.floor(h / 24)} d`;
};

/** How long ago. */
export function relativeAge(iso) {
  if (!iso) return '—';
  const ms = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(ms) || ms < 0) return '—';
  return span(ms);
}

/**
 * How long ago, in words and in the page's language ("4 minutes ago", "hace 4 minutos"), where a short "4 m" could be read as
 * months: who changed something, and when.
 */
export function timeAgo(iso, locale = 'en') {
  if (!iso) return '—';
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (!Number.isFinite(s)) return '—';
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  const steps = [[60, 'second', 1], [3600, 'minute', 60], [86400, 'hour', 3600], [86400 * 30, 'day', 86400], [86400 * 365, 'month', 86400 * 30]];
  for (const [under, unit, size] of steps) if (Math.abs(s) < under) return rtf.format(-Math.round(s / size), unit);
  return rtf.format(-Math.round(s / (86400 * 365)), 'year');
}

/** How long until; null once it is due. */
export function timeUntil(iso) {
  if (!iso) return null;
  const ms = new Date(iso).getTime() - Date.now();
  if (!Number.isFinite(ms) || ms <= 0) return null;
  return span(ms + 59_999);
}

export function fullDateTime(iso) {
  return iso ? new Date(iso).toLocaleString() : '—';
}

export function timeOfDay(iso) {
  return iso ? new Date(iso).toLocaleTimeString() : '—';
}

export function durationLabel(ms) {
  if (!ms || ms < 0) return null;
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.floor(ms / 60000)}m ${Math.round((ms % 60000) / 1000)}s`;
}

/** A count of tokens in a few characters: 950, 12.3k, 4.1M. */
export function tokensLabel(n) {
  const v = Number(n) || 0;
  if (v < 1000) return String(v);
  if (v < 1_000_000) return `${(v / 1000).toFixed(v < 10_000 ? 1 : 0)}k`;
  return `${(v / 1_000_000).toFixed(1)}M`;
}
