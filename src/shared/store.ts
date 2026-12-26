import { chmodSync, existsSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import type {
  ConfigUpdatePatch,
  ConversationSessionState,
  PluginConfig,
  PredictionState,
  PublicPluginConfig,
  SessionStoreState,
  TurnTriggerEvent
} from './types.js';
import { resolveConversationDisplayTitle } from './antigravity-meta.js';
import { getDataPaths, type DataPaths, type ResolveDataDirOptions } from './paths.js';

const MAX_RETAINED_SESSIONS = 50;

interface PersistedTriggerFile extends TurnTriggerEvent {
  byConversation?: Record<string, TurnTriggerEvent>;
}

export function normalizeConversationKey(conversationId?: string): string {
  const trimmed = conversationId?.trim();
  return trimmed ? trimmed : 'default';
}

export function deriveSessionTitle(
  _lastUserInput?: string,
  cwd?: string,
  conversationId?: string
): string {
  return resolveConversationDisplayTitle({ conversationId, cwd });
}

function pruneSessions(
  sessions: Record<string, ConversationSessionState>,
  maxCount: number
): Record<string, ConversationSessionState> {
  const entries = Object.entries(sessions);
  if (entries.length <= maxCount) return sessions;
  entries.sort((a, b) => (b[1].updatedAt || '').localeCompare(a[1].updatedAt || ''));
  return Object.fromEntries(entries.slice(0, maxCount));
}

function pruneTriggers(
  triggers: Record<string, TurnTriggerEvent>,
  maxCount: number
): Record<string, TurnTriggerEvent> {
  const entries = Object.entries(triggers);
  if (entries.length <= maxCount) return triggers;
  entries.sort((a, b) => (b[1].timestamp || '').localeCompare(a[1].timestamp || ''));
  return Object.fromEntries(entries.slice(0, maxCount));
}

export const DEFAULT_CONFIG: PluginConfig = {
  mode: 'subscription',
  autoTrigger: true,
  panelCompact: false,
  sendShortcut: 'ctrl_enter',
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

  const sendShortcut =
    raw?.sendShortcut === 'enter' || raw?.sendShortcut === 'ctrl_enter'
      ? raw.sendShortcut
      : DEFAULT_CONFIG.sendShortcut;

  const protocol =
    raw?.customApi?.protocol === 'gemini' ||
    raw?.customApi?.protocol === 'openai_compatible' ||
    raw?.customApi?.protocol === 'anthropic'
      ? raw.customApi.protocol
      : DEFAULT_CONFIG.customApi.protocol;

  return {
    mode,
    autoTrigger: typeof raw?.autoTrigger === 'boolean' ? raw.autoTrigger : DEFAULT_CONFIG.autoTrigger,
    panelCompact:
      typeof raw?.panelCompact === 'boolean' ? raw.panelCompact : DEFAULT_CONFIG.panelCompact,
    sendShortcut,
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

  constructor(explicitDataDir?: string, options?: ResolveDataDirOptions) {
    this.paths = getDataPaths(explicitDataDir, options);
  }

  get dataDir(): string {
    return this.paths.dataDir;
  }

  get pathsInfo(): DataPaths {
    return this.paths;
  }

  get triggerPath(): string {
    return this.paths.triggerPath;
  }

  /**
   * Cheap stat-based change signature for `latest-turn.json` so idle polling
   * avoids repeated file reads and JSON parses when no new turn arrived.
   */
  getTriggerFileSignature(): string {
    try {
      const stat = statSync(this.paths.triggerPath);
      return `${Math.trunc(stat.mtimeMs)}:${Math.trunc(stat.ctimeMs)}:${stat.size}`;
    } catch {
      return '';
    }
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

  readSessionStore(): SessionStoreState {
    const raw = readJsonSafe<SessionStoreState | PredictionState>(this.paths.statePath);
    if (!raw || typeof raw !== 'object') {
      return { version: 2, sessions: {} };
    }

    if ('version' in raw && raw.version === 2 && raw.sessions && typeof raw.sessions === 'object') {
      const normalizedSessions: Record<string, ConversationSessionState> = {};
      for (const [key, entry] of Object.entries(raw.sessions)) {
        if (!entry || typeof entry !== 'object') continue;
        const pred = entry.prediction ?? { ...DEFAULT_PREDICTION_STATE };
        normalizedSessions[key] = {
          conversationId: entry.conversationId || key,
          title:
            entry.title ||
            deriveSessionTitle(entry.lastUserInput || pred.lastUserInput, entry.cwd, key),
          transcriptPath: entry.transcriptPath || pred.transcriptPath,
          lastUserInput: entry.lastUserInput || pred.lastUserInput,
          cwd: entry.cwd,
          prediction: {
            ...DEFAULT_PREDICTION_STATE,
            ...pred,
            suggestions: Array.isArray(pred.suggestions) ? pred.suggestions : []
          },
          updatedAt: entry.updatedAt || pred.updatedAt || ''
        };
      }
      return {
        version: 2,
        activeConversationId: raw.activeConversationId,
        sessions: normalizedSessions
      };
    }

    // Seamless migration from v1 single-state predictions.json
    const legacy = raw as PredictionState;
    const key = normalizeConversationKey(legacy.conversationId);
    const updatedAt = legacy.updatedAt || new Date().toISOString();
    const prediction: PredictionState = {
      ...DEFAULT_PREDICTION_STATE,
      ...legacy,
      conversationId: legacy.conversationId || (key === 'default' ? undefined : key),
      suggestions: Array.isArray(legacy.suggestions) ? legacy.suggestions : []
    };
    return {
      version: 2,
      activeConversationId: key,
      sessions: {
        [key]: {
          conversationId: key,
          title: deriveSessionTitle(prediction.lastUserInput, undefined, key),
          transcriptPath: prediction.transcriptPath,
          lastUserInput: prediction.lastUserInput,
          prediction,
          updatedAt
        }
      }
    };
  }

  writeSessionPrediction(
    conversationId: string | undefined,
    state: PredictionState,
    meta?: { cwd?: string; setActive?: boolean }
  ): SessionStoreState {
    const store = this.readSessionStore();
    const key = normalizeConversationKey(conversationId || state.conversationId);
    const prev = store.sessions[key];
    const now = state.updatedAt || new Date().toISOString();
    const lastUserInput = state.lastUserInput?.trim() || prev?.lastUserInput;
    const cwd = meta?.cwd || prev?.cwd;

    const nextPrediction: PredictionState = {
      ...DEFAULT_PREDICTION_STATE,
      ...state,
      conversationId: key === 'default' ? state.conversationId : key,
      suggestions: Array.isArray(state.suggestions) ? state.suggestions : [],
      updatedAt: now
    };

    const nextSessions = pruneSessions(
      {
        ...store.sessions,
        [key]: {
          conversationId: key,
          title: deriveSessionTitle(lastUserInput, cwd, key),
          transcriptPath: state.transcriptPath || prev?.transcriptPath,
          lastUserInput,
          cwd,
          prediction: nextPrediction,
          updatedAt: now
        }
      },
      MAX_RETAINED_SESSIONS
    );

    const nextStore: SessionStoreState = {
      version: 2,
      activeConversationId:
        meta?.setActive === false ? store.activeConversationId ?? key : key,
      sessions: nextSessions
    };

    writeJsonAtomic(this.paths.statePath, nextStore, false);
    return nextStore;
  }

  readPredictionState(conversationId?: string): PredictionState {
    const store = this.readSessionStore();
    const requestedKey = conversationId?.trim();
    if (requestedKey && store.sessions[requestedKey]) {
      return store.sessions[requestedKey].prediction;
    }
    if (store.activeConversationId && store.sessions[store.activeConversationId]) {
      return store.sessions[store.activeConversationId].prediction;
    }
    const ordered = Object.values(store.sessions).sort((a, b) =>
      (b.updatedAt || '').localeCompare(a.updatedAt || '')
    );
    return ordered[0]?.prediction ?? { ...DEFAULT_PREDICTION_STATE };
  }

  writePredictionState(state: PredictionState): void {
    this.writeSessionPrediction(state.conversationId, state);
  }

  readLatestTrigger(conversationId?: string): TurnTriggerEvent | undefined {
    const raw = readJsonSafe<PersistedTriggerFile>(this.paths.triggerPath);
    if (!raw || typeof raw !== 'object') return undefined;
    const requestedKey = conversationId?.trim();
    if (requestedKey && raw.byConversation?.[requestedKey]) {
      return raw.byConversation[requestedKey];
    }
    if (requestedKey && normalizeConversationKey(raw.conversationId) === requestedKey) {
      return {
        eventId: raw.eventId,
        conversationId: raw.conversationId,
        transcriptPath: raw.transcriptPath,
        lastUserInput: raw.lastUserInput,
        modelName: raw.modelName,
        cwd: raw.cwd,
        timestamp: raw.timestamp
      };
    }
    if (requestedKey) {
      return undefined;
    }
    return {
      eventId: raw.eventId,
      conversationId: raw.conversationId,
      transcriptPath: raw.transcriptPath,
      lastUserInput: raw.lastUserInput,
      modelName: raw.modelName,
      cwd: raw.cwd,
      timestamp: raw.timestamp
    };
  }

  readAllTriggers(): TurnTriggerEvent[] {
    const raw = readJsonSafe<PersistedTriggerFile>(this.paths.triggerPath);
    if (!raw || typeof raw !== 'object') return [];
    if (raw.byConversation && typeof raw.byConversation === 'object') {
      return Object.values(raw.byConversation)
        .filter((item) => item && typeof item.eventId === 'string' && item.eventId.length > 0)
        .sort((a, b) => (a.timestamp || '').localeCompare(b.timestamp || ''));
    }
    if (typeof raw.eventId === 'string' && raw.eventId.length > 0) {
      return [
        {
          eventId: raw.eventId,
          conversationId: raw.conversationId,
          transcriptPath: raw.transcriptPath,
          lastUserInput: raw.lastUserInput,
          modelName: raw.modelName,
          cwd: raw.cwd,
          timestamp: raw.timestamp
        }
      ];
    }
    return [];
  }

  writeLatestTrigger(event: TurnTriggerEvent): void {
    const existing = readJsonSafe<PersistedTriggerFile>(this.paths.triggerPath);
    const map: Record<string, TurnTriggerEvent> = {};
    if (existing?.byConversation && typeof existing.byConversation === 'object') {
      Object.assign(map, existing.byConversation);
    } else if (existing && typeof existing.eventId === 'string' && existing.eventId) {
      map[normalizeConversationKey(existing.conversationId)] = {
        eventId: existing.eventId,
        conversationId: existing.conversationId,
        transcriptPath: existing.transcriptPath,
        lastUserInput: existing.lastUserInput,
        modelName: existing.modelName,
        cwd: existing.cwd,
        timestamp: existing.timestamp
      };
    }

    const key = normalizeConversationKey(event.conversationId);
    map[key] = event;
    const pruned = pruneTriggers(map, MAX_RETAINED_SESSIONS);

    const payload: PersistedTriggerFile = {
      ...event,
      byConversation: pruned
    };
    writeJsonAtomic(this.paths.triggerPath, payload, false);
  }

  /**
   * Physically deletes persisted predictions and turn trigger records for one or more
   * conversations from `predictions.json` and `latest-turn.json` (unlinking the trigger
   * file when no records remain).
   */
  deleteConversations(conversationIds: string[]): string[] {
    const targetKeys = new Set(
      conversationIds
        .filter((id) => typeof id === 'string' && id.trim().length > 0)
        .map((id) => normalizeConversationKey(id))
    );
    if (targetKeys.size === 0) return [];

    const removed = new Set<string>();

    // 1. Delete from predictions.json
    if (existsSync(this.paths.statePath)) {
      const store = this.readSessionStore();
      let changed = false;
      for (const key of targetKeys) {
        if (key in store.sessions) {
          delete store.sessions[key];
          removed.add(key);
          changed = true;
        }
      }
      if (store.activeConversationId && targetKeys.has(store.activeConversationId)) {
        const remaining = Object.values(store.sessions).sort((a, b) =>
          (b.updatedAt || '').localeCompare(a.updatedAt || '')
        );
        store.activeConversationId = remaining[0]?.conversationId;
        changed = true;
      }
      if (changed) {
        writeJsonAtomic(this.paths.statePath, store, false);
      }
    }

    // 2. Delete from latest-turn.json (or unlink completely when empty)
    const raw = readJsonSafe<PersistedTriggerFile>(this.paths.triggerPath);
    if (raw && typeof raw === 'object') {
      const map: Record<string, TurnTriggerEvent> = {};
      if (raw.byConversation && typeof raw.byConversation === 'object') {
        Object.assign(map, raw.byConversation);
      } else if (typeof raw.eventId === 'string' && raw.eventId) {
        map[normalizeConversationKey(raw.conversationId)] = {
          eventId: raw.eventId,
          conversationId: raw.conversationId,
          transcriptPath: raw.transcriptPath,
          lastUserInput: raw.lastUserInput,
          modelName: raw.modelName,
          cwd: raw.cwd,
          timestamp: raw.timestamp
        };
      }

      let triggerChanged = false;
      for (const key of targetKeys) {
        if (key in map) {
          delete map[key];
          removed.add(key);
          triggerChanged = true;
        }
      }

      const topKey = normalizeConversationKey(raw.conversationId);
      const topRemoved = targetKeys.has(topKey);
      if (topRemoved && raw.eventId) {
        removed.add(topKey);
        triggerChanged = true;
      }

      if (triggerChanged) {
        const remaining = Object.values(map).sort((a, b) =>
          (b.timestamp || '').localeCompare(a.timestamp || '')
        );
        if (remaining.length === 0) {
          try {
            unlinkSync(this.paths.triggerPath);
          } catch {
            // Ignore ENOENT
          }
        } else {
          const newest = remaining[0];
          writeJsonAtomic(
            this.paths.triggerPath,
            {
              ...newest,
              byConversation: map
            },
            false
          );
        }
      }
    }

    return Array.from(removed);
  }
}
