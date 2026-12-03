
export const DEFAULT_DELIMITERS = ['/*%', '%*/'];

const escape = (text) => text.replace(/[-/|\\{}()[\]^$+*?.]/g, '\\$&');
const FEATURE = /feature\.([A-Za-z0-9_$]+)/g;
const IF = /^if\s*\(([\s\S]*)\)\s*\{$/;
const ELSE_IF = /^\}\s*else\s+if\s*\(([\s\S]*)\)\s*\{$/;
const ELSE = /^\}\s*else\s*\{$/;
const CLOSE = /^\}$/;

export const plainExpression = (expression) => expression.replace(/feature\./g, '').replace(/\s+/g, ' ').trim();
export const featuresIn = (expression) => [...new Set([...expression.matchAll(FEATURE)].map((m) => m[1]))];

export const delimiterTable = (configText, overrides = {}) => {
  const table = {};
  try {
    const config = typeof configText === 'string' ? JSON.parse(configText) : configText;
    for (const entry of config?.delimiters ?? []) {
      for (const ext of entry.extension ?? []) if (entry.start && entry.end) table[String(ext).toLowerCase()] = [entry.start, entry.end];
    }
  } catch { return { ...(overrides && typeof overrides === 'object' ? overrides : {}) }; }
  let extra = overrides;
  if (typeof overrides === 'string') { try { extra = JSON.parse(overrides || '{}'); } catch { extra = {}; } }
  return { ...table, ...(extra && typeof extra === 'object' ? extra : {}) };
};

export const delimitersFor = (path, table = {}) => {
  let map = table;
  if (typeof table === 'string') { try { map = JSON.parse(table || '{}'); } catch { map = {}; } }
  const ext = String(path).split('/').pop().split('.').slice(1).pop()?.toLowerCase();
  const pair = ext && map?.[ext];
  return Array.isArray(pair) && pair.length === 2 && pair.every((p) => typeof p === 'string' && p) ? pair : DEFAULT_DELIMITERS;
};

export const blockEvents = (code) => {
  const events = [];
  const src = String(code);
  let i = 0;
  let afterElse = false;
  const skipSpace = (k) => { while (k < src.length && /\s/.test(src[k])) k++; return k; };
  while (i < src.length) {
    const ch = src[i];
    if (ch === '"' || ch === "'" || ch === '`') {
      for (i++; i < src.length && src[i] !== ch; i++) if (src[i] === '\\') i++;
      i++; afterElse = false; continue;
    }
    if (ch === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (ch === '/' && src[i + 1] === '*') { const end = src.indexOf('*/', i + 2); i = end < 0 ? src.length : end + 2; continue; }
    if (ch === '{') { events.push({ type: 'open', kind: 'block' }); i++; afterElse = false; continue; }
    if (ch === '}') { events.push({ type: 'close' }); i++; afterElse = false; continue; }
    if (/[A-Za-z_$]/.test(ch)) {
      let k = i;
      while (k < src.length && /[\w$]/.test(src[k])) k++;
      const word = src.slice(i, k);
      const prev = src[i - 1];
      if (prev === '.' ) { i = k; afterElse = false; continue; }
      if (word === 'else') {
        const n = skipSpace(k);
        if (src[n] === '{') { events.push({ type: 'open', kind: 'else' }); i = n + 1; afterElse = false; continue; }
        afterElse = true; i = k; continue;
      }
      if (word === 'if') {
        const n = skipSpace(k);
        if (src[n] === '(') {
          let depth = 0; let q = n; let quote = '';
          for (; q < src.length; q++) {
            const c = src[q];
            if (quote) { if (c === '\\') q++; else if (c === quote) quote = ''; continue; }
            if (c === '"' || c === "'" || c === '`') quote = c;
            else if (c === '(') depth++;
            else if (c === ')' && --depth === 0) break;
          }
          const body = skipSpace(q + 1);
          if (depth === 0 && src[body] === '{') {
            events.push({ type: 'open', kind: afterElse ? 'elseif' : 'if', condition: src.slice(n + 1, q) });
            i = body + 1; afterElse = false; continue;
          }
          i = q + 1; afterElse = false; continue;
        }
      }
      i = k; afterElse = false; continue;
    }
    if (!/\s/.test(ch)) afterElse = false;
    i++;
  }
  return events;
};

export const parseAnnotations = (text, { delimiters = DEFAULT_DELIMITERS } = {}) => {
  const regions = [];
  const stack = [];
  let lastClosed = null;
  for (const op of parseOperators(text, { delimiters })) {
    if (op.kind === 'echo' || op.kind === 'header') continue;
    lastClosed = null;
    for (const ev of blockEvents(op.code)) {
      if (ev.type === 'close') {
        const region = stack.pop();
        if (region) { region.endLine = op.endLine; region.contentEnd = op.start }
        lastClosed = region ?? { expression: undefined, features: [] };
        continue;
      }
      if (ev.kind === 'block') { stack.push(null); lastClosed = null; continue; }
      let region;
      if (ev.kind === 'if') region = { startLine: op.startLine, endLine: op.startLine, expression: plainExpression(ev.condition), condition: ev.condition.trim(), features: featuresIn(ev.condition) };
      else if (ev.kind === 'elseif') region = { startLine: op.startLine, endLine: op.startLine, expression: plainExpression(ev.condition), condition: ev.condition.trim(), features: featuresIn(ev.condition), elseOf: lastClosed?.expression ?? '' };
      else region = { startLine: op.startLine, endLine: op.startLine, expression: `!(${lastClosed?.expression ?? ''})`, features: lastClosed?.features ?? [], elseOf: lastClosed?.expression ?? '', plainElse: true };
      Object.assign(region, { markerStart: op.start, contentStart: op.end, contentEnd: text.length });
      lastClosed = null;
      regions.push(region);
      stack.push(region);
    }
  }
  const last = text.split('\n').length;
  for (const region of stack) if (region) { region.endLine = last; region.unclosed = true; region.contentEnd = text.length; }
  return regions;
};

export const parseOperators = (text, { delimiters = DEFAULT_DELIMITERS } = {}) => {
  const [start, end] = delimiters;
  const block = new RegExp(`${escape(start)}([\\s\\S]*?)${escape(end)}`, 'g');
  const lineStarts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') lineStarts.push(i + 1);
  const lineOf = (offset) => {
    let lo = 0; let hi = lineStarts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (lineStarts[mid] <= offset) lo = mid; else hi = mid - 1; }
    return lo + 1;
  };
  const out = [];
  for (const match of text.matchAll(block)) {
    const raw = match[1];
    const base = { startLine: lineOf(match.index), endLine: lineOf(match.index + match[0].length - 1), start: match.index, end: match.index + match[0].length };
    if (raw.startsWith('@') && match.index === 0) { out.push({ ...base, kind: 'header', code: raw.slice(1).trim(), features: featuresIn(raw), vars: [] }); continue; }
    if (raw.trim().startsWith('=')) { out.push({ ...base, kind: 'echo', code: raw.trim().slice(1).trim(), features: featuresIn(raw), vars: [] }); continue; }
    const code = raw.trim().replace(/\s+/g, ' ');
    const opens = /\{\s*$/.test(code);
    let kind = 'code';
    if (IF.test(code)) kind = 'if';
    else if (ELSE_IF.test(code)) kind = 'elseif';
    else if (ELSE.test(code)) kind = 'else';
    else if (CLOSE.test(code)) kind = 'close';
    else if (opens && /^(for|while|do|switch)\b|\.(forEach|map|filter|flatMap|reduce)\s*\(/.test(code)) kind = 'loop';
    else if (/^\}/.test(code) || opens) kind = opens ? 'loop' : 'close';
    out.push({ ...base, kind, code: raw.trim(), features: featuresIn(raw), vars: declared(raw) });
  }
  return out;
};

export const declared = (code) => {
  const text = String(code);
  const names = [];
  for (const m of text.matchAll(/\b(?:var|let|const)\s+/g)) {
    let depth = 0; let quote = ''; let piece = ''; const pieces = [];
    for (let i = m.index + m[0].length; i < text.length; i++) {
      const ch = text[i];
      if (quote) { piece += ch; if (ch === '\\') piece += text[++i] ?? ''; else if (ch === quote) quote = ''; continue; }
      if (ch === '"' || ch === "'" || ch === '`') { quote = ch; piece += ch; continue; }
      if ('([{'.includes(ch)) depth++;
      else if (')]}'.includes(ch)) { if (--depth < 0) break; } else if (depth === 0 && ch === ';') break;
      if (depth === 0 && ch === ',') { pieces.push(piece); piece = ''; continue; }
      piece += ch;
    }
    pieces.push(piece);
    for (const p of pieces) { const id = /^\s*([A-Za-z_$][\w$]*)\s*(=|$)/.exec(p); if (id) names.push(id[1]); }
  }
  return [...new Set(names)];
};

const RESERVED = new Set(['true', 'false', 'null', 'undefined']);

export const cleanExpression = (feature) => {
  const text = String(feature ?? '').trim().replace(/\bfeature\./g, '');
  if (!text || !/^[\w$\s|&!()]+$/.test(text) || /^[\s|&!()]*$/.test(text)) return null;
  const words = text.match(/[\w$]+/g) ?? [];
  if (!words.every((w) => /^[A-Za-z_$][\w$]*$/.test(w) && !RESERVED.has(w))) return null;
  let depth = 0;
  for (const ch of text) { if (ch === '(') depth++; else if (ch === ')' && --depth < 0) return null; }
  return depth === 0 ? text.replace(/\s+/g, ' ') : null;
};

const lineSplit = (text) => { const eol = text.includes('\r\n') ? '\r\n' : '\n'; return { eol, lines: text.split(/\r?\n/) }; };

export const linesOfSelection = (selection) => ({
  startLine: selection.startLineNumber,
  endLine: selection.endColumn === 1 && selection.endLineNumber > selection.startLineNumber ? selection.endLineNumber - 1 : selection.endLineNumber,
});

export const annotateRange = (text, { startLine, endLine, feature, delimiters = DEFAULT_DELIMITERS }) => {
  const expression = cleanExpression(feature);
  if (!expression) throw new Error('expression');
  const { eol, lines } = lineSplit(text);
  if (endLine === lines.length && endLine > startLine && lines[endLine - 1] === '') endLine--;
  const indent = /^\s*/.exec(lines[startLine - 1] ?? '')[0];
  const [s, e] = delimiters;
  lines.splice(endLine, 0, `${indent}${s} } ${e}`);
  lines.splice(startLine - 1, 0, `${indent}${s} if (${expression.replace(/[A-Za-z_$][\w$]*/g, (id) => `feature.${id}`)}) { ${e}`);
  return lines.join(eol);
};

export const regionAt = (regions, line) => regions.filter((r) => r.startLine <= line && line <= r.endLine).sort((a, b) => (a.endLine - a.startLine) - (b.endLine - b.startLine))[0] ?? null;

export const removeAnnotation = (text, { line, delimiters = DEFAULT_DELIMITERS }) => {
  const regions = parseAnnotations(text, { delimiters });
  const region = regionAt(regions, line);
  if (!region) throw new Error('none');
  if (region.elseOf !== undefined || regions.some((r) => r.elseOf !== undefined && r.startLine === region.endLine)) throw new Error('else');
  const { eol, lines } = lineSplit(text);
  const [s, e] = delimiters;
  const marker = new RegExp(`${escape(s)}[\\s\\S]*?${escape(e)}`);
  const strip = (index) => {
    const value = lines[index];
    lines[index] = value.replace(marker, '').trim() === '' ? null : value.replace(marker, '');
  };
  strip(region.endLine - 1);
  strip(region.startLine - 1);
  return { text: lines.filter((l) => l !== null).join(eol), region };
};
