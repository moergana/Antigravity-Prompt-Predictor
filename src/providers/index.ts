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
    '当前为主对话生成模式，建议会在主对话完成回复时由当前 Agent 推送；如需手动后台刷新，请切换至「订阅账号模型」或「自定义外部 API」。'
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
          ? '「主对话生成 → 侧边栏草稿箱」无需外部配置，已就绪。'
          : '「主对话生成 → 原生选择卡片」无需外部配置，已就绪。'
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, message };
  }
}
