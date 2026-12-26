import type { ConversationMessage, CustomApiConfig, PluginConfig, ProviderResult } from '../shared/types.js';
import {
  buildPredictionPrompts,
  parseSuggestionsFromText,
  PREDICTION_JSON_SCHEMA
} from './prompt-template.js';

interface GeminiResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string }>;
    };
  }>;
  error?: { message?: string };
}

function buildGeminiEndpoint(baseUrl: string, model: string): string {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const cleanModel = model.replace(/^models\//, '');
  return `${cleanBase}/models/${encodeURIComponent(cleanModel)}:generateContent`;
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

export async function predictWithGeminiApi(
  messages: ConversationMessage[],
  config: PluginConfig,
  signal?: AbortSignal
): Promise<ProviderResult> {
  const startedAt = Date.now();
  const api = config.customApi;
  if (!api.apiKey) {
    throw new Error('未配置 Gemini API Key，请先在设置中填写 API Key。');
  }

  const { systemPrompt, userPrompt } = buildPredictionPrompts(messages, config);
  const url = buildGeminiEndpoint(api.baseUrl, api.model);

  const response = await fetchWithTimeout(
    url,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': api.apiKey
      },
      body: JSON.stringify({
        system_instruction: {
          parts: [{ text: systemPrompt }]
        },
        contents: [
          {
            role: 'user',
            parts: [{ text: userPrompt }]
          }
        ],
        generationConfig: {
          temperature: 0.4,
          responseMimeType: 'application/json',
          responseSchema: PREDICTION_JSON_SCHEMA
        }
      })
    },
    api.timeoutMs,
    signal
  );

  const rawBody = await response.text();
  let parsed: GeminiResponse = {};
  try {
    parsed = JSON.parse(rawBody) as GeminiResponse;
  } catch {
    // Handled below via status check
  }

  if (!response.ok) {
    const detail = parsed.error?.message || rawBody.slice(0, 260);
    throw new Error(`Gemini API 请求失败 (HTTP ${response.status}): ${detail}`);
  }

  const text =
    parsed.candidates?.[0]?.content?.parts
      ?.map((part) => part.text ?? '')
      .join('')
      .trim() ?? '';

  const suggestions = parseSuggestionsFromText(text, config.suggestionCount);
  if (suggestions.length === 0) {
    throw new Error('Gemini API 返回内容无法解析为建议列表，请检查模型配置。');
  }

  return {
    suggestions,
    modelUsed: api.model,
    latencyMs: Date.now() - startedAt
  };
}

export async function testGeminiConnection(api: CustomApiConfig): Promise<string> {
  if (!api.apiKey) {
    throw new Error('请先填写 Gemini API Key。');
  }
  const url = buildGeminiEndpoint(api.baseUrl, api.model);
  const response = await fetchWithTimeout(
    url,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': api.apiKey
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: 'Reply with OK.' }] }],
        generationConfig: { maxOutputTokens: 16 }
      })
    },
    Math.min(api.timeoutMs, 12_000)
  );
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`HTTP ${response.status}: ${text.slice(0, 240)}`);
  }
  return `Gemini API 连接成功（模型：${api.model}）`;
}
