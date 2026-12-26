import type { ConversationMessage, CustomApiConfig, PluginConfig, ProviderResult } from '../shared/types.js';
import { buildPredictionPrompts, parseSuggestionsFromText } from './prompt-template.js';

interface AnthropicResponse {
  content?: Array<{ type?: string; text?: string }>;
  error?: { message?: string };
}

function buildMessagesUrl(baseUrl: string): string {
  const clean = baseUrl.replace(/\/+$/, '');
  if (clean.endsWith('/messages')) {
    return clean;
  }
  if (clean.endsWith('/v1')) {
    return `${clean}/messages`;
  }
  return `${clean}/v1/messages`;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  externalSignal?: AbortSignal
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('timeout')), timeoutMs);
  const onExternalAbort = () => controller.abort(externalSignal?.reason);
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

export async function predictWithAnthropicApi(
  messages: ConversationMessage[],
  config: PluginConfig,
  signal?: AbortSignal
): Promise<ProviderResult> {
  const startedAt = Date.now();
  const api = config.customApi;
  if (!api.apiKey) {
    throw new Error('未配置 Anthropic API Key，请先在设置中填写 API Key。');
  }

  const { systemPrompt, userPrompt } = buildPredictionPrompts(messages, config);
  const url = buildMessagesUrl(api.baseUrl);

  const response = await fetchWithTimeout(
    url,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': api.apiKey,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify({
        model: api.model,
        max_tokens: 1024,
        temperature: 0.4,
        system: systemPrompt,
        messages: [{ role: 'user', content: userPrompt }]
      })
    },
    api.timeoutMs,
    signal
  );

  const rawBody = await response.text();
  let parsed: AnthropicResponse = {};
  try {
    parsed = JSON.parse(rawBody) as AnthropicResponse;
  } catch {
    // Handled below
  }

  if (!response.ok) {
    const detail = parsed.error?.message || rawBody.slice(0, 260);
    throw new Error(`Anthropic API 请求失败 (HTTP ${response.status}): ${detail}`);
  }

  const text =
    parsed.content
      ?.filter((block) => block.type === 'text' && typeof block.text === 'string')
      .map((block) => block.text ?? '')
      .join('\n') ?? '';

  const suggestions = parseSuggestionsFromText(text, config.suggestionCount);
  if (suggestions.length === 0) {
    throw new Error('Anthropic API 返回内容无法解析为有效的建议列表。');
  }

  return {
    suggestions,
    modelUsed: api.model,
    latencyMs: Date.now() - startedAt
  };
}

export async function testAnthropicConnection(api: CustomApiConfig): Promise<string> {
  if (!api.apiKey) {
    throw new Error('请先填写 Anthropic API Key。');
  }
  const url = buildMessagesUrl(api.baseUrl);
  const response = await fetchWithTimeout(
    url,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': api.apiKey,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify({
        model: api.model,
        max_tokens: 16,
        messages: [{ role: 'user', content: 'Reply with OK.' }]
      })
    },
    Math.min(api.timeoutMs, 12_000)
  );
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`HTTP ${response.status}: ${text.slice(0, 240)}`);
  }
  return `Anthropic API 连接成功（模型：${api.model}）`;
}
