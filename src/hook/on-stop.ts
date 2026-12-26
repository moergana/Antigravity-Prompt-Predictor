import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { inferDataDirFromTranscriptPath } from '../shared/paths.js';
import { PluginStore } from '../shared/store.js';
import { hasLatestTurnCalledTool } from '../shared/transcript.js';
import type { OutputLanguage, PluginConfig } from '../shared/types.js';
import { INTERNAL_RECURSION_ENV } from '../providers/agy-cli-provider.js';

export interface StopHookInput {
  conversationId?: string;
  rootConversationId?: string;
  transcriptPath?: string;
  lastUserInput?: string;
  modelName?: string;
  cwd?: string;
  fullyIdle?: boolean;
  continuationActive?: boolean;
  terminationReason?: string;
}

export interface StopHookOutput {
  decision?: 'continue';
  reason?: string;
}

function languageHint(language: OutputLanguage): string {
  if (language === 'zh') return '请使用简体中文。';
  if (language === 'en') return 'Write all suggestions in English.';
  return '请与用户最近的对话语言保持一致。';
}

export function handleStopHookEvent(
  input: StopHookInput,
  store: PluginStore,
  env: NodeJS.ProcessEnv = process.env
): StopHookOutput {
  // Never recurse when this process was launched by our own background `agy` predictor
  if (env[INTERNAL_RECURSION_ENV] === '1') {
    return {};
  }

  // Skip while background tasks are still active or when the user canceled / errored out
  if (input.fullyIdle === false) {
    return {};
  }
  if (
    input.terminationReason === 'USER_CANCELED' ||
    input.terminationReason === 'ERROR' ||
    input.terminationReason === 'MAX_TOKEN_BUDGET_EXCEEDED'
  ) {
    return {};
  }

  // Skip subagent stops; only predict for top-level user conversations
  if (
    input.conversationId &&
    input.rootConversationId &&
    input.conversationId !== input.rootConversationId
  ) {
    return {};
  }

  // Never re-trigger or overwrite latest-turn.json on a Stop-hook continuation turn,
  // so in-flight background predictions and turn metadata stay intact.
  if (input.continuationActive) {
    return {};
  }

  const config: PluginConfig = store.readConfig();

  // Always record the latest turn metadata so manual "Re-predict" works even if autoTrigger is off
  if (input.transcriptPath) {
    store.writeLatestTrigger({
      eventId: randomUUID(),
      conversationId: input.conversationId ?? '',
      transcriptPath: input.transcriptPath,
      lastUserInput: input.lastUserInput ?? '',
      modelName: input.modelName,
      cwd: input.cwd,
      timestamp: new Date().toISOString()
    });
  }

  if (!config.autoTrigger) {
    return {};
  }

  // Mode 1A: Built-in main agent publishes suggestions to the side panel draft box
  if (config.mode === 'builtin_panel') {
    if (
      input.transcriptPath &&
      hasLatestTurnCalledTool(input.transcriptPath, ['publish_suggestions'])
    ) {
      return {};
    }
    return {
      decision: 'continue',
      reason: [
        `[Prompt Predictor · 侧边栏推送] 请基于刚刚结束的对话，立即调用一次插件工具 \`publish_suggestions\`（MCP 服务器 \`prompt-predictor_predictor\`），提供 ${config.suggestionCount} 条具体、可执行的下一句候选提示词（每条包含简短 label、完整的 prompt 正文与简短 rationale）。`,
        languageHint(config.language),
        '调用完成后直接结束本轮，不要重复输出额外解释文字。'
      ].join(' ')
    };
  }

  // Mode 1B: Built-in main agent presents native ask_question choice card
  if (config.mode === 'builtin_ask_question') {
    if (input.transcriptPath && hasLatestTurnCalledTool(input.transcriptPath, ['ask_question'])) {
      return {};
    }
    return {
      decision: 'continue',
      reason: [
        `[Prompt Predictor · 原生选择卡片] 请基于刚刚结束的对话，立即调用一次内置工具 \`ask_question\`，给用户提供 ${config.suggestionCount} 个具体、可直接执行的下一步提示词选项（推荐项放第一位）。`,
        languageHint(config.language),
        '不要在调用前输出多余废话。'
      ].join(' ')
    };
  }

  // Mode 2 (subscription) & Mode 3 (custom_api): always non-blocking with zero chat intrusion
  return {};
}

function main(): void {
  let raw = '';
  try {
    raw = readFileSync(0, 'utf8');
  } catch {
    process.stdout.write('{}\n');
    return;
  }

  let input: StopHookInput = {};
  if (raw.trim()) {
    try {
      input = JSON.parse(raw) as StopHookInput;
    } catch {
      process.stdout.write('{}\n');
      return;
    }
  }

  try {
    const hasExplicitEnvDir = Boolean(
      process.env.PROMPT_PREDICTOR_DATA_DIR?.trim() || process.env.PLUGIN_DATA?.trim()
    );
    const inferredDir = hasExplicitEnvDir
      ? undefined
      : inferDataDirFromTranscriptPath(input.transcriptPath);
    const store = new PluginStore(inferredDir);
    const output = handleStopHookEvent(input, store);
    process.stdout.write(`${JSON.stringify(output)}\n`);
  } catch {
    // Hooks fail open cleanly
    process.stdout.write('{}\n');
  }
}

const isDirectExecution =
  process.argv[1] &&
  (process.argv[1].endsWith('on-stop.mjs') || process.argv[1].endsWith('on-stop.ts'));

if (isDirectExecution) {
  main();
}
