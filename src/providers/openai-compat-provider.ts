import type { ConversationMessage, CustomApiConfig, PluginConfig, ProviderResult } from '../shared/types.js';
import { buildPredictionPrompts, parseSuggestionsFromText } from './prompt-template.js';

interface OpenAiCompatResponse {
  choices?: Array<{
    message?: {
      content?: string | Array<{ type?: string; text?: string }>;
    };
  }>;
  error?: { message?: string };
}

function buildChatCompletionsUrl(baseUrl: string): string {
  const clean = baseUrl.replace(/\/+$/, '');
  if (clean.endsWith('/chat/completions')) {
    return clean;
  }
  return `${clean}/chat/completions`;
}

function buildHeaders(apiKey: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json'
  };
  if (apiKey.trim()) {
    headers.Authorization = `Bearer ${apiKey.trim()}`;
  }
  return headers;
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

function extractMessageText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((item) =>
        item && typeof item === 'object' && 'text' in item && typeof item.text === 'string'
          ? item.text
          : ''
      )
      .join('\n');
  }
  return '';
}

export async function predictWithOpenAiCompat(
  messages: ConversationMessage[],
  config: PluginConfig,
  signal?: AbortSignal
): Promise<ProviderResult> {
  const startedAt = Date.now();
  const api = config.customApi;
  if (!api.baseUrl || !api.model) {
    throw new Error('请填写完整的 Base URL 和模型名称。');
  }

  const { systemPrompt, userPrompt } = buildPredictionPrompts(messages, config);
  const url = buildChatCompletionsUrl(api.baseUrl);
  const headers = buildHeaders(api.apiKey);

  const payload = {
    model: api.model,
    temperature: 0.4,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt }
    ]
  };

  // First try JSON object mode; fall back without response_format for providers that reject it
  let response = await fetchWithTimeout(
    url,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        ...payload,
        response_format: { type: 'json_object' }
      })
    },
    api.timeoutMs,
    signal
  );

  if (response.status === 400 || response.status === 422) {
    const errText = await response.text();
    if (/response_format|json_object/i.test(errText)) {
      response = await fetchWithTimeout(
        url,
        {
          method: 'POST',
          headers,
          body: JSON.stringify(payload)
        },
        api.timeoutMs,
        signal
      );
    } else {
      throw new Error(`OpenAI 兼容 API 请求失败 (HTTP ${response.status}): ${errText.slice(0, 260)}`);
    }
  }

  const rawBody = await response.text();
  let parsed: OpenAiCompatResponse = {};
  try {
    parsed = JSON.parse(rawBody) as OpenAiCompatResponse;
  } catch {
    // Handled below
  }

  if (!response.ok) {
    const detail = parsed.error?.message || rawBody.slice(0, 260);
    throw new Error(`OpenAI 兼容 API 请求失败 (HTTP ${response.status}): ${detail}`);
  }

  const text = extractMessageText(parsed.choices?.[0]?.message?.content);
  const suggestions = parseSuggestionsFromText(text, config.suggestionCount);
  if (suggestions.length === 0) {
    throw new Error('接口返回内容无法解析为有效的建议 JSON，请检查模型能力或提示词设置。');
  }

  return {
    suggestions,
    modelUsed: api.model,
    latencyMs: Date.now() - startedAt
  };
}

export async function testOpenAiCompatConnection(api: CustomApiConfig): Promise<string> {
  if (!api.baseUrl || !api.model) {
    throw new Error('请先填写 Base URL 和模型名称。');
  }
  const url = buildChatCompletionsUrl(api.baseUrl);
  const response = await fetchWithTimeout(
    url,
    {
      method: 'POST',
      headers: buildHeaders(api.apiKey),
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
  return `OpenAI 兼容接口连接成功（模型：${api.model}）`;
}
