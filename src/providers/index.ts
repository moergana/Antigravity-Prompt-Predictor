import type { ConversationMessage, PluginConfig, ProviderResult } from '../shared/types.js';
import { checkAgyEnvironment, predictWithAgyCli } from './agy-cli-provider.js';
import { predictWithAnthropicApi, testAnthropicConnection } from './anthropic-provider.js';
import { predictWithGeminiApi, testGeminiConnection } from './gemini-provider.js';
import { predictWithOpenAiCompat, testOpenAiCompatConnection } from './openai-compat-provider.js';

export async function runBackgroundPrediction(
  messages: ConversationMessage[],
  config: PluginConfig,
  signal?: AbortSignal
): Promise<ProviderResult> {
  if (messages.length === 0) {
    throw new Error('尚未捕获到可分析的对话上下文，请先在主对话完成一轮交流。');
  }

  if (config.mode === 'subscription') {
    return predictWithAgyCli(messages, config, signal);
  }

  if (config.mode === 'custom_api') {
    switch (config.customApi.protocol) {
      case 'gemini':
        return predictWithGeminiApi(messages, config, signal);
      case 'openai_compatible':
        return predictWithOpenAiCompat(messages, config, signal);
      case 'anthropic':
        return predictWithAnthropicApi(messages, config, signal);
    }
  }

  throw new Error(
    '当前为模式 1（内置主 Agent 生成模式），建议会在主对话完成回复时由主 Agent 推送；如需手动后台刷新，请切换至模式 2 或模式 3。'
  );
}

export async function testActiveProvider(config: PluginConfig): Promise<{ ok: boolean; message: string }> {
  try {
    if (config.mode === 'subscription') {
      const status = await checkAgyEnvironment();
      return {
        ok: status.installed && status.authenticated && status.models.length > 0,
        message: status.message
      };
    }

    if (config.mode === 'custom_api') {
      let message = '';
      switch (config.customApi.protocol) {
        case 'gemini':
          message = await testGeminiConnection(config.customApi);
          break;
        case 'openai_compatible':
          message = await testOpenAiCompatConnection(config.customApi);
          break;
        case 'anthropic':
          message = await testAnthropicConnection(config.customApi);
          break;
      }
      return { ok: true, message };
    }

    return {
      ok: true,
      message:
        config.mode === 'builtin_panel'
          ? '模式 1A（内置主 Agent → 侧边栏草稿箱）无需外部配置，已就绪。'
          : '模式 1B（内置主 Agent → 原生 ask_question 卡片）无需外部配置，已就绪。'
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, message };
  }
}
