/**
 * The agents talk to the model in the Anthropic Messages shape (core/llm.js). For a model behind an OpenAI-compatible endpoint
 * (OpenAI, Mistral, OpenRouter, Ollama, vLLM...), this turns a request into a chat completions one and the answer back into the
 * Messages shape, so nothing else changes: text and tool_use blocks out, tool_result blocks in, and the tokens as `usage`.
 */

const textOf = (content) => {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return content == null ? '' : JSON.stringify(content);
  return content.map((b) => (b?.type === 'text' ? b.text : typeof b === 'string' ? b : '')).join('');
};

/** Messages-shape conversation → chat completions messages. */
export const toChatMessages = (system, messages = []) => {
  const out = system ? [{ role: 'system', content: system }] : [];
  for (const m of messages) {
    if (typeof m.content === 'string') {
      out.push({ role: m.role, content: m.content });
      continue;
    }
    const blocks = m.content ?? [];
    if (m.role === 'assistant') {
      const calls = blocks.filter((b) => b.type === 'tool_use');
      out.push({
        role: 'assistant',
        content: blocks.filter((b) => b.type === 'text').map((b) => b.text).join('') || null,
        ...(calls.length
          ? { tool_calls: calls.map((b) => ({ id: b.id, type: 'function', function: { name: b.name, arguments: JSON.stringify(b.input ?? {}) } })) }
          : {}),
      });
      continue;
    }
    // a person's turn: the tool results first (each its own message, as the API wants them), then what they wrote
    for (const b of blocks.filter((x) => x.type === 'tool_result')) {
      out.push({ role: 'tool', tool_call_id: b.tool_use_id, content: (b.is_error ? 'Error: ' : '') + textOf(b.content) });
    }
    const text = blocks.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
    if (text) out.push({ role: 'user', content: text });
  }
  return out;
};

/** Messages-shape tools → chat completions functions. */
export const toChatTools = (tools) =>
  tools?.length ? tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description ?? '', parameters: t.input_schema ?? { type: 'object', properties: {} } } })) : undefined;

const STOP = { stop: 'end_turn', tool_calls: 'tool_use', function_call: 'tool_use', length: 'max_tokens' };

/** A chat completions answer → a Messages-shape response (`content`, `stop_reason`, `usage`). */
export const fromChatCompletion = (body) => {
  const choice = body?.choices?.[0] ?? {};
  const msg = choice.message ?? {};
  const content = [];
  if (msg.content) content.push({ type: 'text', text: textOf(msg.content) });
  for (const call of msg.tool_calls ?? []) {
    let input;
    try {
      input = call.function?.arguments ? JSON.parse(call.function.arguments) : {};
    } catch {
      // what the model wrote could not be read: the tool says so, and the model can try again
      input = { _unreadableArguments: String(call.function?.arguments ?? '') };
    }
    content.push({ type: 'tool_use', id: call.id, name: call.function?.name, input });
  }
  const u = body?.usage ?? {};
  const cached = u.prompt_tokens_details?.cached_tokens ?? 0;
  return {
    content,
    stop_reason: STOP[choice.finish_reason] ?? (content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn'),
    usage: { input_tokens: (u.prompt_tokens ?? 0) - cached, output_tokens: u.completion_tokens ?? 0, cache_read_input_tokens: cached, cache_creation_input_tokens: 0 },
  };
};

/** One call to an OpenAI-compatible endpoint, for the model `entry` of the catalogue (core/models.js). */
export const createChat = async (entry, { system, messages, tools, maxTokens }, { fetchFn = fetch } = {}) => {
  const key = entry.apiKeyEnv ? process.env[entry.apiKeyEnv] : null;
  const res = await fetchFn(`${entry.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) },
    body: JSON.stringify({ model: entry.model, messages: toChatMessages(system, messages), tools: toChatTools(tools), [entry.tokensField ?? 'max_tokens']: maxTokens }),
    signal: AbortSignal.timeout(10 * 60_000),
  });
  if (!res.ok) {
    const detail = (await res.text().catch(() => '')).slice(0, 300);
    throw new Error(`The model "${entry.label}" answered ${res.status}: ${detail}`);
  }
  return fromChatCompletion(await res.json());
};
