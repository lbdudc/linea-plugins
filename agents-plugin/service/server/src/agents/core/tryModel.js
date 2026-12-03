import { catalogue } from './models.js';
import { complete, withModel } from './llm.js';
import { forLine } from './usage.js';

/**
 * One short call to a model of the catalogue, to see that the service can use it (its key and address work, and it answers):
 * `{ ok, ms, reply }`, or `{ ok: false, error }` saying why not. A model the service lacks something for is not called: it says what
 * is missing. What the call spends counts for the line (`lineId`, as 'test'), like the chat about it.
 */
export async function tryModel(id, lineId = null) {
  const model = catalogue().find((m) => m.id === id);
  if (!model) return { ok: false, error: 'unknown' };
  if (!model.available) return { ok: false, error: 'needs', needs: model.needs };
  const started = Date.now();
  try {
    const { text } = await forLine(lineId, 'test', () =>
      withModel(id, () => complete({ messages: [{ role: 'user', content: 'Reply with the single word OK.' }], maxTokens: 64 })));
    return { ok: true, ms: Date.now() - started, reply: String(text ?? '').trim().slice(0, 80) };
  } catch (error) {
    // the provider's own words (no key ever appears in them: it goes in a header)
    return { ok: false, ms: Date.now() - started, error: String(error?.message ?? error).slice(0, 300) };
  }
}
