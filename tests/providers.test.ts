import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  parseAgyModelsOutput,
  resolveSubscriptionModel
} from '../src/providers/agy-cli-provider.js';
import { predictWithAnthropicApi } from '../src/providers/anthropic-provider.js';
import { predictWithGeminiApi } from '../src/providers/gemini-provider.js';
import { predictWithOpenAiCompat } from '../src/providers/openai-compat-provider.js';
import { DEFAULT_CONFIG } from '../src/shared/store.js';
import type { ConversationMessage, PluginConfig } from '../src/shared/types.js';

const sampleMessages: ConversationMessage[] = [
  { role: 'user', content: '帮我实现了登录接口' },
  { role: 'assistant', content: '已完成登录接口与 JWT 签发逻辑。' }
];

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe('agy models parser', () => {
  it('parses tab-separated agy models output and ignores status header', () => {
    const raw = [
      'Fetching available models...',
      'gemini-4-hydrogen-low\tGemini Hydrogen (Low)',
      'gemini-helium-low\tGemini Helium (Low)',
      'claude-sonnet-5-5-low\tClaude Sonnet 5.5 (Low)'
    ].join('\n');

    const models = parseAgyModelsOutput(raw);
    expect(models).toEqual([
      { id: 'gemini-4-hydrogen-low', label: 'Gemini Hydrogen (Low)' },
      { id: 'gemini-helium-low', label: 'Gemini Helium (Low)' },
      { id: 'claude-sonnet-5-5-low', label: 'Claude Sonnet 5.5 (Low)' }
    ]);
  });

  it('resolves subscription model to the first fetched model when unset or retired', () => {
    const models = [
      { id: 'gemini-4-neon-high', label: 'Gemini Neon (High)' },
      { id: 'gemini-helium-low', label: 'Gemini Helium (Low)' }
    ];

    expect(resolveSubscriptionModel('', models)).toEqual({
      model: 'gemini-4-neon-high',
      autoSelected: true
    });
    expect(resolveSubscriptionModel('gemini-4-hydrogen-low', models)).toEqual({
      model: 'gemini-4-neon-high',
      autoSelected: true
    });
    expect(resolveSubscriptionModel('gemini-helium-low', models)).toEqual({
      model: 'gemini-helium-low',
      autoSelected: false
    });
    expect(resolveSubscriptionModel('', [])).toEqual({
      model: '',
      autoSelected: false
    });
  });
});

describe('custom API providers', () => {
  it('calls Gemini REST API with x-goog-api-key header and parses JSON response', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toContain('/models/gemini-2.5-flash:generateContent');
      expect((init?.headers as Record<string, string>)['x-goog-api-key']).toBe('test-gem-key');
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      suggestions: [
                        { label: '补充测试', prompt: '给登录接口补充集成测试', rationale: '确保鉴权正确' }
                      ]
                    })
                  }
                ]
              }
            }
          ]
        }),
        { status: 200 }
      );
    });
    globalThis.fetch = fetchMock as typeof fetch;

    const cfg: PluginConfig = {
      ...DEFAULT_CONFIG,
      mode: 'custom_api',
      customApi: {
        ...DEFAULT_CONFIG.customApi,
        protocol: 'gemini',
        apiKey: 'test-gem-key',
        model: 'gemini-2.5-flash'
      }
    };

    const res = await predictWithGeminiApi(sampleMessages, cfg);
    expect(res.suggestions).toHaveLength(1);
    expect(res.suggestions[0].prompt).toBe('给登录接口补充集成测试');
  });

  it('retries OpenAI-compatible API without response_format when backend rejects json_object', async () => {
    let calls = 0;
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      calls += 1;
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      if (calls === 1) {
        expect(body.response_format).toEqual({ type: 'json_object' });
        return new Response('Unsupported parameter: response_format json_object', { status: 400 });
      }
      expect(body.response_format).toBeUndefined();
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: '{"suggestions":[{"label":"限流保护","prompt":"为登录接口增加速率限制"}]}'
              }
            }
          ]
        }),
        { status: 200 }
      );
    });
    globalThis.fetch = fetchMock as typeof fetch;

    const cfg: PluginConfig = {
      ...DEFAULT_CONFIG,
      mode: 'custom_api',
      customApi: {
        protocol: 'openai_compatible',
        baseUrl: 'http://127.0.0.1:11434/v1',
        apiKey: '',
        model: 'qwen2.5:7b',
        timeoutMs: 10_000
      }
    };

    const res = await predictWithOpenAiCompat(sampleMessages, cfg);
    expect(calls).toBe(2);
    expect(res.suggestions[0].label).toBe('限流保护');
  });

  it('calls Anthropic Messages API with x-api-key header', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe('https://api.anthropic.com/v1/messages');
      expect((init?.headers as Record<string, string>)['x-api-key']).toBe('sk-ant-test');
      return new Response(
        JSON.stringify({
          content: [
            {
              type: 'text',
              text: '{"suggestions":[{"label":"安全审计","prompt":"检查 JWT 过期时间与刷新机制"}]}'
            }
          ]
        }),
        { status: 200 }
      );
    });
    globalThis.fetch = fetchMock as typeof fetch;

    const cfg: PluginConfig = {
      ...DEFAULT_CONFIG,
      mode: 'custom_api',
      customApi: {
        protocol: 'anthropic',
        baseUrl: 'https://api.anthropic.com',
        apiKey: 'sk-ant-test',
        model: 'claude-3-5-haiku-latest',
        timeoutMs: 10_000
      }
    };

    const res = await predictWithAnthropicApi(sampleMessages, cfg);
    expect(res.suggestions[0].prompt).toContain('JWT');
  });
});
