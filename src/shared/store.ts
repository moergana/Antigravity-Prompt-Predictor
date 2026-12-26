import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import type {
  ConfigUpdatePatch,
  PluginConfig,
  PredictionState,
  PublicPluginConfig,
  TurnTriggerEvent
} from './types.js';
import { getDataPaths } from './paths.js';

export const DEFAULT_CONFIG: PluginConfig = {
  mode: 'subscription',
  autoTrigger: true,
  suggestionCount: 3,
  contextTurns: 2,
  maxCharsPerMessage: 2000,
  language: 'auto',
  customSystemPrompt: '',
  subscription: {
    model: '',
    timeoutMs: 45_000
  },
  customApi: {
    protocol: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    apiKey: '',
    model: 'gemini-2.5-flash',
    timeoutMs: 20_000
  }
};

export const DEFAULT_PREDICTION_STATE: PredictionState = {
  status: 'idle',
  suggestions: []
};

export function maskApiKey(apiKey: string): string {
  const trimmed = apiKey.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) return '••••••••';
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

export function toPublicConfig(config: PluginConfig): PublicPluginConfig {
  const { apiKey, ...restCustomApi } = config.customApi;
  return {
    ...config,
    customApi: {
      ...restCustomApi,
      hasApiKey: apiKey.trim().length > 0,
      apiKeyMasked: maskApiKey(apiKey)
    }
  };
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, Math.round(parsed)));
}

export function normalizeConfig(raw: Partial<PluginConfig> | undefined): PluginConfig {
  const mode =
    raw?.mode === 'builtin_panel' ||
    raw?.mode === 'builtin_ask_question' ||
    raw?.mode === 'subscription' ||
    raw?.mode === 'custom_api'
      ? raw.mode
      : DEFAULT_CONFIG.mode;

  const language =
    raw?.language === 'auto' || raw?.language === 'zh' || raw?.language === 'en'
      ? raw.language
      : DEFAULT_CONFIG.language;

  const protocol =
    raw?.customApi?.protocol === 'gemini' ||
    raw?.customApi?.protocol === 'openai_compatible' ||
    raw?.customApi?.protocol === 'anthropic'
      ? raw.customApi.protocol
      : DEFAULT_CONFIG.customApi.protocol;

  return {
    mode,
    autoTrigger: typeof raw?.autoTrigger === 'boolean' ? raw.autoTrigger : DEFAULT_CONFIG.autoTrigger,
    suggestionCount: clampInt(raw?.suggestionCount, DEFAULT_CONFIG.suggestionCount, 1, 4),
    contextTurns: clampInt(raw?.contextTurns, DEFAULT_CONFIG.contextTurns, 1, 5),
    maxCharsPerMessage: clampInt(
      raw?.maxCharsPerMessage,
      DEFAULT_CONFIG.maxCharsPerMessage,
      400,
      8000
    ),
    language,
    customSystemPrompt:
      typeof raw?.customSystemPrompt === 'string'
        ? raw.customSystemPrompt.slice(0, 4000)
        : DEFAULT_CONFIG.customSystemPrompt,
    subscription: {
      model:
        typeof raw?.subscription?.model === 'string'
          ? raw.subscription.model.trim()
          : DEFAULT_CONFIG.subscription.model,
      timeoutMs: clampInt(
        raw?.subscription?.timeoutMs,
        DEFAULT_CONFIG.subscription.timeoutMs,
        5_000,
        90_000
      )
    },
    customApi: {
      protocol,
      baseUrl:
        typeof raw?.customApi?.baseUrl === 'string' && raw.customApi.baseUrl.trim()
          ? raw.customApi.baseUrl.trim().replace(/\/+$/, '')
          : DEFAULT_CONFIG.customApi.baseUrl,
      apiKey:
        typeof raw?.customApi?.apiKey === 'string'
          ? raw.customApi.apiKey.trim()
          : DEFAULT_CONFIG.customApi.apiKey,
      model:
        typeof raw?.customApi?.model === 'string' && raw.customApi.model.trim()
          ? raw.customApi.model.trim()
          : DEFAULT_CONFIG.customApi.model,
      timeoutMs: clampInt(
        raw?.customApi?.timeoutMs,
        DEFAULT_CONFIG.customApi.timeoutMs,
        5_000,
        90_000
      )
    }
  };
}

function writeJsonAtomic(filePath: string, payload: unknown, restricted = false): void {
  const suffix = randomBytes(6).toString('hex');
  const tmpPath = `${filePath}.tmp.${process.pid}.${suffix}`;
  const serialized = `${JSON.stringify(payload, null, 2)}\n`;
  writeFileSync(tmpPath, serialized, {
    encoding: 'utf8',
    mode: restricted ? 0o600 : 0o644
  });
  renameSync(tmpPath, filePath);
  if (restricted) {
    try {
      chmodSync(filePath, 0o600);
    } catch {
      // chmod is a best-effort hardening step on Windows
    }
  }
}

function readJsonSafe<T>(filePath: string): T | undefined {
  try {
    if (!existsSync(filePath)) return undefined;
    const raw = readFileSync(filePath, 'utf8');
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
}

export class PluginStore {
  private readonly paths;

  constructor(explicitDataDir?: string) {
    this.paths = getDataPaths(explicitDataDir);
  }

  get dataDir(): string {
    return this.paths.dataDir;
  }

  get triggerPath(): string {
    return this.paths.triggerPath;
  }

  readConfig(): PluginConfig {
    const raw = readJsonSafe<Partial<PluginConfig>>(this.paths.configPath);
    return normalizeConfig(raw);
  }

  updateConfig(patch: ConfigUpdatePatch): PluginConfig {
    const current = this.readConfig();
    const nextCustomApi = {
      ...current.customApi,
      ...patch.customApi
    };

    // Keep existing API key unless the caller explicitly clears or replaces it
    if (patch.customApi?.clearApiKey) {
      nextCustomApi.apiKey = '';
    } else if (patch.customApi?.apiKey === undefined || patch.customApi.apiKey === '') {
      nextCustomApi.apiKey = current.customApi.apiKey;
    }

    const merged = normalizeConfig({
      ...current,
      ...patch,
      subscription: {
        ...current.subscription,
        ...patch.subscription
      },
      customApi: nextCustomApi
    });

    writeJsonAtomic(this.paths.configPath, merged, true);
    return merged;
  }

  readPredictionState(): PredictionState {
    const raw = readJsonSafe<PredictionState>(this.paths.statePath);
    if (!raw || typeof raw !== 'object') {
      return { ...DEFAULT_PREDICTION_STATE };
    }
    return {
      ...DEFAULT_PREDICTION_STATE,
      ...raw,
      suggestions: Array.isArray(raw.suggestions) ? raw.suggestions : []
    };
  }

  writePredictionState(state: PredictionState): void {
    writeJsonAtomic(this.paths.statePath, state, false);
  }

  readLatestTrigger(): TurnTriggerEvent | undefined {
    return readJsonSafe<TurnTriggerEvent>(this.paths.triggerPath);
  }

  writeLatestTrigger(event: TurnTriggerEvent): void {
    writeJsonAtomic(this.paths.triggerPath, event, false);
  }
}
