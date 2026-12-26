import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type {
  AgyEnvironmentStatus,
  ConversationMessage,
  PluginConfig,
  ProviderResult,
  SubscriptionModelInfo
} from '../shared/types.js';
import {
  buildPredictionPrompts,
  extractSuggestionsFromStructured,
  parseSuggestionsFromText,
  PREDICTION_JSON_SCHEMA
} from './prompt-template.js';

export const INTERNAL_RECURSION_ENV = 'AGY_PROMPT_PREDICTOR_INTERNAL';

interface ExecResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  timedOut: boolean;
}

function runCommand(
  executable: string,
  args: string[],
  timeoutMs: number,
  signal?: AbortSignal
): Promise<ExecResult> {
  return new Promise((resolve) => {
    const child = execFile(
      executable,
      args,
      {
        timeout: timeoutMs,
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true,
        env: {
          ...process.env,
          [INTERNAL_RECURSION_ENV]: '1'
        },
        signal
      },
      (error, stdout, stderr) => {
        const err = error as (NodeJS.ErrnoException & { killed?: boolean; code?: number | string }) | null;
        const timedOut = Boolean(err?.killed && !signal?.aborted);
        const exitCode = typeof err?.code === 'number' ? err.code : error ? 1 : 0;
        resolve({
          stdout: stdout ?? '',
          stderr: stderr ?? '',
          exitCode,
          timedOut
        });
      }
    );

    // Ensure child does not keep stdin open waiting for interactive input
    child.stdin?.end();
  });
}

/**
 * Locates the `agy` CLI executable on PATH or common platform install directories.
 */
export async function findAgyExecutable(): Promise<string | undefined> {
  const candidates: string[] = [];

  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA;
    if (localAppData) {
      candidates.push(join(localAppData, 'agy', 'bin', 'agy.exe'));
      candidates.push(join(localAppData, 'Programs', 'agy', 'agy.exe'));
    }
    candidates.push(join(homedir(), '.local', 'bin', 'agy.exe'));
  } else {
    candidates.push(join(homedir(), '.local', 'bin', 'agy'));
    candidates.push('/usr/local/bin/agy');
    candidates.push('/opt/homebrew/bin/agy');
  }

  // First check PATH via system locator
  const locator = process.platform === 'win32' ? 'where.exe' : 'which';
  const located = await runCommand(locator, ['agy'], 3_000);
  if (located.exitCode === 0 && located.stdout.trim()) {
    const firstPath = located.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.length > 0 && existsSync(line));
    if (firstPath) {
      return firstPath;
    }
  }

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }

  return undefined;
}

/**
 * Parses `agy models` stdout lines such as:
 *   gemini-4-hydrogen-low\tGemini Hydrogen (Low)
 */
export function parseAgyModelsOutput(output: string): SubscriptionModelInfo[] {
  const models: SubscriptionModelInfo[] = [];
  const seen = new Set<string>();

  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^fetching\b/i.test(line) || /^model\b/i.test(line) || line.startsWith('-')) {
      continue;
    }

    let id = '';
    let label = '';
    if (line.includes('\t')) {
      const [left, ...rest] = line.split('\t');
      id = left.trim();
      label = rest.join(' ').trim();
    } else {
      const match = line.match(/^([a-z0-9._-]+)\s{2,}(.+)$/i);
      if (!match) continue;
      id = match[1].trim();
      label = match[2].trim();
    }

    if (!id || !/^[a-z0-9._-]+$/i.test(id) || seen.has(id)) {
      continue;
    }
    seen.add(id);
    models.push({ id, label: label || id });
  }

  return models;
}

/**
 * Resolves the effective subscription model from the fetched `agy models` list.
 * - Returns empty model when no models were fetched (caller must surface an error).
 * - Preserves `configuredModel` if it is present in the fetched list.
 * - Otherwise falls back to the first model in `models` so deprecated/unset defaults recover cleanly.
 */
export function resolveSubscriptionModel(
  configuredModel: string,
  models: SubscriptionModelInfo[]
): { model: string; autoSelected: boolean } {
  if (models.length === 0) {
    return { model: '', autoSelected: false };
  }
  const trimmed = configuredModel.trim();
  if (trimmed && models.some((m) => m.id === trimmed)) {
    return { model: trimmed, autoSelected: false };
  }
  return { model: models[0].id, autoSelected: true };
}

/**
 * Two-stage preflight check for Mode 2 (subscription via `agy` CLI):
 *   1. Verify `agy` binary is installed.
 *   2. Probe `agy models` to verify login/authentication and fetch selectable models.
 */
export async function checkAgyEnvironment(): Promise<AgyEnvironmentStatus> {
  const checkedAt = new Date().toISOString();
  const executablePath = await findAgyExecutable();

  if (!executablePath) {
    return {
      installed: false,
      authenticated: false,
      message: '未检测到本机安装的 Antigravity CLI (agy)。请先安装 agy，或一键切换至模式 1A / 模式 3。',
      checkedAt,
      models: []
    };
  }

  const probe = await runCommand(executablePath, ['models'], 12_000);
  const combined = `${probe.stdout}\n${probe.stderr}`.trim();
  const models = parseAgyModelsOutput(probe.stdout);

  if (probe.exitCode === 0 && models.length > 0) {
    return {
      installed: true,
      authenticated: true,
      executablePath,
      message: `已检测到 agy CLI 并通过账号鉴权（共 ${models.length} 个可用模型）。`,
      checkedAt,
      models
    };
  }

  if (probe.exitCode === 0 && models.length === 0) {
    return {
      installed: true,
      authenticated: false,
      executablePath,
      message: '已检测到 agy CLI，但未获取到任何可用模型列表（返回为空或格式无法解析），请检查账号状态或点击重试。',
      checkedAt,
      models: []
    };
  }

  const authHint = /auth|login|sign\s*in|credential|unauthorized/i.test(combined);
  return {
    installed: true,
    authenticated: false,
    executablePath,
    message: authHint
      ? '已检测到 agy CLI，但尚未登录账号。请在终端运行一次 `agy` 完成登录，或切换到其他模式。'
      : `已检测到 agy CLI，但获取模型列表失败：${combined.slice(0, 220) || '未知错误'}`,
    checkedAt,
    models: []
  };
}

export async function predictWithAgyCli(
  messages: ConversationMessage[],
  config: PluginConfig,
  signal?: AbortSignal
): Promise<ProviderResult> {
  const startedAt = Date.now();
  const executablePath = await findAgyExecutable();
  if (!executablePath) {
    throw new Error(
      '未检测到本机安装的 agy CLI。请先安装 Antigravity CLI，或在设置中切换至模式 1A（内置）或模式 3（自定义 API）。'
    );
  }

  const modelId = config.subscription.model.trim();
  if (!modelId) {
    throw new Error(
      '未能获取到可用的订阅模型列表，无法确定预测模型。请先刷新模型列表检查 agy 登录状态，或切换至模式 1A / 模式 3。'
    );
  }

  const { systemPrompt, userPrompt } = buildPredictionPrompts(messages, config);
  const combinedPrompt = `${systemPrompt}\n\n${userPrompt}`.slice(0, 14_000);

  const args = [
    '-p',
    combinedPrompt,
    '--model',
    modelId,
    '--output-format',
    'json',
    '--json-schema',
    JSON.stringify(PREDICTION_JSON_SCHEMA)
  ];

  const result = await runCommand(executablePath, args, config.subscription.timeoutMs, signal);

  if (signal?.aborted) {
    throw new Error('预测请求已被新一轮对话取消。');
  }
  if (result.timedOut) {
    throw new Error(`agy CLI 预测超时（>${Math.round(config.subscription.timeoutMs / 1000)}s）。`);
  }
  if (result.exitCode !== 0) {
    const detail = (result.stderr || result.stdout).trim().slice(0, 320);
    if (/auth|login|sign\s*in/i.test(detail)) {
      throw new Error('agy CLI 尚未登录，请先在终端运行 `agy` 完成账号登录，或切换至其他模式。');
    }
    throw new Error(`agy CLI 执行失败（退出码 ${result.exitCode}）：${detail || '无错误输出'}`);
  }

  let suggestions = [] as ReturnType<typeof parseSuggestionsFromText>;
  try {
    const envelope = JSON.parse(result.stdout) as {
      structured_output?: unknown;
      response?: string;
    };
    suggestions = extractSuggestionsFromStructured(
      envelope.structured_output,
      config.suggestionCount
    );
    if (suggestions.length === 0 && typeof envelope.response === 'string') {
      suggestions = parseSuggestionsFromText(envelope.response, config.suggestionCount);
    }
  } catch {
    suggestions = parseSuggestionsFromText(result.stdout, config.suggestionCount);
  }

  if (suggestions.length === 0) {
    throw new Error('agy CLI 返回结果中未能解析出有效预测建议，请尝试更换模型或重试。');
  }

  return {
    suggestions,
    modelUsed: modelId,
    latencyMs: Date.now() - startedAt
  };
}
