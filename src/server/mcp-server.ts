import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema
} from '@modelcontextprotocol/sdk/types.js';
import {
  checkAgyEnvironment,
  disposeAgyWorker,
  hasActiveAgyWorker,
  resolveSubscriptionModel,
  sweepStaleAgyTempDirs
} from '../providers/agy-cli-provider.js';
import { runBackgroundPrediction, testActiveProvider } from '../providers/index.js';
import {
  deriveRecentContentPreview,
  detectLatestViewedAntigravityConversation,
  isAntigravityConversationDeleted,
  resolveAntigravityTranscriptPath,
  resolveConversationDisplayTitle
} from '../shared/antigravity-meta.js';
import {
  cleanupDataDirsOnUninstall,
  inferAppDataDirFromTranscriptPath,
  type ResolveDataDirOptions
} from '../shared/paths.js';
import { isPidAlive, shouldRunMcpInPassiveMode } from '../shared/process-guard.js';
import {
  normalizeConversationKey,
  PluginStore,
  toPublicConfig
} from '../shared/store.js';
import { extractRecentMessages } from '../shared/transcript.js';
import { listSlashItems, searchWorkspaceFiles } from '../shared/workspace-discovery.js';
import type {
  AgyEnvironmentStatus,
  ConfigUpdatePatch,
  ConversationSessionSummary,
  ListSlashItemsPayload,
  PanelStatePayload,
  PromptSuggestion,
  SearchFilesPayload,
  TurnTriggerEvent
} from '../shared/types.js';

const PANEL_RESOURCE_URI = 'ui://prompt-predictor/panel.html';
const APP_MIME_TYPE = 'text/html;profile=mcp-app';

function parseDataDirArg(argv: string[]): string | undefined {
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--data-dir' && argv[i + 1]) {
      return argv[i + 1];
    }
    if (argv[i].startsWith('--data-dir=')) {
      return argv[i].slice('--data-dir='.length);
    }
  }
  return undefined;
}

function resolvePanelHtmlPath(): string {
  const currentDir = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    resolve(currentDir, '../ui/panel.html'),
    resolve(currentDir, '../../dist/ui/panel.html')
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return candidates[0];
}

function loadPanelHtml(): string {
  const htmlPath = resolvePanelHtmlPath();
  if (!existsSync(htmlPath)) {
    return `<!doctype html><html><body><p>Prompt Predictor UI bundle not found at ${htmlPath}. Run <code>pnpm build</code> first.</p></body></html>`;
  }
  return readFileSync(htmlPath, 'utf8');
}

function formatSuggestionsPlainText(suggestions: PromptSuggestion[], header: string): string {
  if (suggestions.length === 0) {
    return `${header}\n（当前暂无预测建议。打开右侧边栏的 Prompt Predictor 面板查看状态或切换模式。）`;
  }
  const lines = suggestions.map(
    (s, idx) =>
      `${idx + 1}. [${s.label}] ${s.prompt}${s.rationale ? `\n   理由：${s.rationale}` : ''}`
  );
  return `${header}\n\n${lines.join('\n\n')}`;
}

export interface PromptPredictorServiceOptions extends ResolveDataDirOptions {
  antigravityRoot?: string;
}

export class PromptPredictorService {
  readonly store: PluginStore;
  private readonly explicitAntigravityRoot?: string;
  private agyStatus: AgyEnvironmentStatus = {
    installed: false,
    authenticated: false,
    message: '正在检测本机 agy CLI 安装与登录状态…',
    checkedAt: '',
    models: []
  };
  private agyCheckInFlight: Promise<AgyEnvironmentStatus> | null = null;
  private handledEventIds = new Map<string, string>();
  private lastTriggerFileSig = '';
  private lastReconcileAt = 0;
  private activeAbortControllers = new Map<string, AbortController>();
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private sweepTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(explicitDataDir?: string, options?: PromptPredictorServiceOptions) {
    this.explicitAntigravityRoot = options?.antigravityRoot?.trim() || undefined;
    this.store = new PluginStore(explicitDataDir, options);
    for (const existing of this.store.readAllTriggers()) {
      if (existing.eventId) {
        this.handledEventIds.set(
          normalizeConversationKey(existing.conversationId),
          existing.eventId
        );
      }
    }
    this.lastTriggerFileSig = this.store.getTriggerFileSignature();
  }

  private resolveScopedAntigravityRoot(): string | undefined {
    if (this.explicitAntigravityRoot) {
      return this.explicitAntigravityRoot;
    }
    const envOverride = process.env.PROMPT_PREDICTOR_ANTIGRAVITY_DIR?.trim();
    if (envOverride) {
      return resolve(envOverride);
    }
    if (/[/\\]plugin_data[/\\]prompt-predictor$/i.test(this.store.dataDir)) {
      const candidate = resolve(this.store.dataDir, '..', '..');
      if (existsSync(candidate)) {
        return candidate;
      }
    }
    const sessionStore = this.store.readSessionStore();
    for (const session of Object.values(sessionStore.sessions)) {
      const inferred = inferAppDataDirFromTranscriptPath(session.transcriptPath);
      if (inferred && existsSync(inferred)) return inferred;
    }
    for (const trigger of this.store.readAllTriggers()) {
      const inferred = inferAppDataDirFromTranscriptPath(trigger.transcriptPath);
      if (inferred && existsSync(inferred)) return inferred;
    }
    return undefined;
  }

  reconcileDeletedConversations(force = false): string[] {
    if (!force && Date.now() - this.lastReconcileAt < 2000) {
      return [];
    }
    this.lastReconcileAt = Date.now();

    const agyRoot = this.resolveScopedAntigravityRoot();
    const sessionStore = this.store.readSessionStore();
    const allTriggers = this.store.readAllTriggers();
    const candidates = new Map<string, string | undefined>();

    for (const session of Object.values(sessionStore.sessions)) {
      candidates.set(session.conversationId, session.transcriptPath || session.prediction.transcriptPath);
    }
    for (const trigger of allTriggers) {
      const convKey = normalizeConversationKey(trigger.conversationId);
      if (!candidates.has(convKey) || !candidates.get(convKey)) {
        candidates.set(convKey, trigger.transcriptPath);
      }
    }

    const deletedIds: string[] = [];
    for (const [conversationId, transcriptPath] of candidates.entries()) {
      if (
        isAntigravityConversationDeleted({
          conversationId,
          transcriptPath,
          antigravityRoot: agyRoot
        })
      ) {
        deletedIds.push(conversationId);
      }
    }

    if (deletedIds.length === 0) {
      return [];
    }

    for (const id of deletedIds) {
      this.activeAbortControllers.get(id)?.abort();
      this.activeAbortControllers.delete(id);
      this.handledEventIds.delete(id);
    }
    const removed = this.store.deleteConversations(deletedIds);
    this.lastTriggerFileSig = this.store.getTriggerFileSignature();
    return removed;
  }

  deleteSessionPredictions(conversationId: string): PanelStatePayload {
    const key = normalizeConversationKey(conversationId);
    this.activeAbortControllers.get(key)?.abort();
    this.activeAbortControllers.delete(key);
    this.handledEventIds.delete(key);
    this.store.deleteConversations([key]);
    this.lastTriggerFileSig = this.store.getTriggerFileSignature();
    return this.getPanelState();
  }

  start(): void {
    // Perform initial non-blocking two-stage agy check on startup only when subscription mode is active
    // (without spawning a warm worker). Other modes stay zero-subprocess until the panel requests a check.
    if (this.store.readConfig().mode === 'subscription') {
      void this.refreshAgyStatus();
    }

    // Poll trigger file written by the non-blocking Stop hook (works reliably with atomic renames on Windows)
    this.pollTimer = setInterval(() => {
      this.checkForNewTurnTrigger();
    }, 600);
    this.pollTimer.unref?.();

    // Sweep stale temp worker directories left behind by crashed or terminated runs
    this.sweepTimer = setTimeout(() => {
      this.sweepTimer = null;
      sweepStaleAgyTempDirs();
    }, 1500);
    this.sweepTimer.unref?.();
  }

  stop(forceImmediate = true): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.sweepTimer) {
      clearTimeout(this.sweepTimer);
      this.sweepTimer = null;
    }
    for (const controller of this.activeAbortControllers.values()) {
      controller.abort();
    }
    this.activeAbortControllers.clear();
    disposeAgyWorker(forceImmediate);
  }

  async refreshAgyStatus(): Promise<AgyEnvironmentStatus> {
    if (this.agyCheckInFlight) {
      return this.agyCheckInFlight;
    }
    this.agyCheckInFlight = checkAgyEnvironment()
      .then((status) => {
        this.agyStatus = status;
        if (status.models.length > 0) {
          const currentConfig = this.store.readConfig();
          const resolved = resolveSubscriptionModel(currentConfig.subscription.model, status.models);
          if (resolved.autoSelected && resolved.model) {
            this.store.updateConfig({
              subscription: { model: resolved.model }
            });
          }
        }
        return status;
      })
      .finally(() => {
        this.agyCheckInFlight = null;
      });
    return this.agyCheckInFlight;
  }

  getPanelState(requestedConversationId?: string): PanelStatePayload {
    this.reconcileDeletedConversations();

    const agyRoot = this.resolveScopedAntigravityRoot();
    const config = this.store.readConfig();
    const sessionStore = this.store.readSessionStore();
    const allTriggers = this.store.readAllTriggers();
    const triggersByConv = new Map<string, TurnTriggerEvent>();
    for (const t of allTriggers) {
      triggersByConv.set(normalizeConversationKey(t.conversationId), t);
    }

    // Populate dropdown strictly from persisted prediction records in predictions.json
    const summaryMap = new Map<string, ConversationSessionSummary>();
    for (const session of Object.values(sessionStore.sessions)) {
      const trigger = triggersByConv.get(session.conversationId);
      const transcriptPath =
        trigger?.transcriptPath ||
        session.transcriptPath ||
        resolveAntigravityTranscriptPath(session.conversationId, { antigravityRoot: agyRoot });
      const cwd = session.cwd || trigger?.cwd;
      const recentContent = deriveRecentContentPreview(
        trigger?.lastUserInput || session.lastUserInput || session.prediction.lastUserInput
      );
      summaryMap.set(session.conversationId, {
        conversationId: session.conversationId,
        title: resolveConversationDisplayTitle({
          conversationId: session.conversationId,
          cwd,
          antigravityRoot: agyRoot
        }),
        ...(recentContent ? { recentContent } : {}),
        status: session.prediction.status,
        suggestionCount: session.prediction.suggestions.length,
        updatedAt: session.updatedAt || trigger?.timestamp || '',
        cwd,
        hasTranscriptContext: Boolean(transcriptPath && existsSync(transcriptPath))
      });
    }

    const sessions = Array.from(summaryMap.values()).sort((a, b) =>
      (b.updatedAt || '').localeCompare(a.updatedAt || '')
    );

    let hostFocusedConversationId: string | undefined;
    if (agyRoot) {
      const latestViewed = detectLatestViewedAntigravityConversation({ antigravityRoot: agyRoot });
      let latestActivity: { conversationId: string; timeMs: number } | undefined;
      for (const trigger of allTriggers) {
        const key = normalizeConversationKey(trigger.conversationId);
        if (key === 'default') continue;
        const ms = Date.parse(trigger.timestamp || '');
        if (!Number.isFinite(ms)) continue;
        if (!latestActivity || ms > latestActivity.timeMs) {
          latestActivity = { conversationId: key, timeMs: ms };
        }
      }
      for (const session of Object.values(sessionStore.sessions)) {
        if (session.conversationId === 'default') continue;
        const ms = Date.parse(session.updatedAt || '');
        if (!Number.isFinite(ms)) continue;
        if (!latestActivity || ms > latestActivity.timeMs) {
          latestActivity = { conversationId: session.conversationId, timeMs: ms };
        }
      }

      if (latestViewed && latestActivity) {
        hostFocusedConversationId =
          latestActivity.timeMs > latestViewed.viewTimeMs
            ? latestActivity.conversationId
            : latestViewed.conversationId;
      } else {
        hostFocusedConversationId = latestViewed?.conversationId ?? latestActivity?.conversationId;
      }
    }

    const requestedKey = requestedConversationId?.trim();
    const activeConversationId =
      requestedKey && summaryMap.has(requestedKey)
        ? requestedKey
        : hostFocusedConversationId
          ? summaryMap.has(hostFocusedConversationId)
            ? hostFocusedConversationId
            : undefined
          : (sessionStore.activeConversationId && summaryMap.has(sessionStore.activeConversationId)
              ? sessionStore.activeConversationId
              : undefined) || sessions[0]?.conversationId;

    const prediction = activeConversationId
      ? sessionStore.sessions[activeConversationId]?.prediction ?? {
          status: 'idle' as const,
          conversationId: activeConversationId === 'default' ? undefined : activeConversationId,
          suggestions: []
        }
      : {
          status: 'idle' as const,
          ...(hostFocusedConversationId ? { conversationId: hostFocusedConversationId } : {}),
          suggestions: []
        };

    const contextConvId = activeConversationId ?? hostFocusedConversationId;
    const activeTranscript =
      (contextConvId
        ? triggersByConv.get(contextConvId)?.transcriptPath ||
          sessionStore.sessions[contextConvId]?.transcriptPath ||
          resolveAntigravityTranscriptPath(contextConvId, { antigravityRoot: agyRoot })
        : undefined) ||
      (!hostFocusedConversationId ? this.store.readLatestTrigger()?.transcriptPath : undefined);
    const hasTranscriptContext = Boolean(activeTranscript && existsSync(activeTranscript));

    return {
      config: toPublicConfig(config),
      prediction,
      agyStatus: this.agyStatus,
      hasTranscriptContext,
      activeConversationId,
      ...(hostFocusedConversationId ? { hostFocusedConversationId } : {}),
      sessions
    };
  }

  resolveWorkspaceCwd(requestedConversationId?: string): string {
    const requestedKey = requestedConversationId?.trim();
    const sessionStore = this.store.readSessionStore();
    if (requestedKey) {
      const fromTrigger = this.store.readLatestTrigger(requestedKey)?.cwd?.trim();
      if (fromTrigger) return fromTrigger;
      const fromSession = sessionStore.sessions[requestedKey]?.cwd?.trim();
      if (fromSession) return fromSession;
    }
    if (sessionStore.activeConversationId) {
      const activeCwd =
        this.store.readLatestTrigger(sessionStore.activeConversationId)?.cwd?.trim() ||
        sessionStore.sessions[sessionStore.activeConversationId]?.cwd?.trim();
      if (activeCwd) return activeCwd;
    }
    const latestCwd = this.store.readLatestTrigger()?.cwd?.trim();
    if (latestCwd) return latestCwd;
    for (const session of Object.values(sessionStore.sessions)) {
      if (session.cwd?.trim()) return session.cwd.trim();
    }
    return process.cwd();
  }

  searchFilesForConversation(
    query = '',
    requestedConversationId?: string,
    limit = 24
  ): SearchFilesPayload {
    const cwd = this.resolveWorkspaceCwd(requestedConversationId);
    return searchWorkspaceFiles(cwd, query, limit);
  }

  listSlashItemsForConversation(
    query = '',
    requestedConversationId?: string
  ): ListSlashItemsPayload {
    const cwd = this.resolveWorkspaceCwd(requestedConversationId);
    return listSlashItems(query, { cwd });
  }

  publishBuiltinSuggestions(
    rawSuggestions: Array<{ label: string; prompt: string; rationale?: string }>,
    conversationId?: string
  ): PanelStatePayload {
    const config = this.store.readConfig();
    const suggestions: PromptSuggestion[] = rawSuggestions
      .filter((item) => item && typeof item.prompt === 'string' && item.prompt.trim().length > 0)
      .slice(0, config.suggestionCount)
      .map((item, idx) => ({
        id: `s${idx + 1}`,
        label: item.label?.trim() || `建议 ${idx + 1}`,
        prompt: item.prompt.trim(),
        ...(item.rationale?.trim() ? { rationale: item.rationale.trim() } : {})
      }));

    const latestTrigger = this.store.readLatestTrigger(conversationId) || this.store.readLatestTrigger();
    const convKey = normalizeConversationKey(conversationId || latestTrigger?.conversationId);
    this.store.writeSessionPrediction(
      convKey,
      {
        status: 'ready',
        conversationId: convKey === 'default' ? undefined : convKey,
        transcriptPath: latestTrigger?.transcriptPath,
        lastUserInput: latestTrigger?.lastUserInput,
        suggestions,
        sourceMode: 'builtin_panel',
        sourceModel: 'current-main-agent',
        updatedAt: new Date().toISOString()
      },
      { cwd: latestTrigger?.cwd }
    );

    return this.getPanelState(convKey);
  }

  updateConfig(patch: ConfigUpdatePatch): PanelStatePayload {
    const prevSubModel = this.store.readConfig().subscription.model;
    let updated = this.store.updateConfig(patch);
    if (updated.mode === 'subscription' && updated.autoTrigger) {
      if (!this.agyStatus.checkedAt) {
        void this.refreshAgyStatus();
      } else if (this.agyStatus.models.length > 0) {
        const resolved = resolveSubscriptionModel(updated.subscription.model, this.agyStatus.models);
        if (resolved.autoSelected && resolved.model) {
          updated = this.store.updateConfig({ subscription: { model: resolved.model } });
        }
      }
      // Dispose any running worker if the selected model changed so the next turn starts lazily with it
      if (hasActiveAgyWorker() && updated.subscription.model !== prevSubModel) {
        disposeAgyWorker(true);
      }
    } else if (updated.mode !== 'subscription' || !updated.autoTrigger) {
      // Free background agy worker process immediately when switching away or disabling auto-trigger
      disposeAgyWorker(true);
    }
    return this.getPanelState();
  }

  private checkForNewTurnTrigger(): void {
    const sig = this.store.getTriggerFileSignature();
    if (!sig || sig === this.lastTriggerFileSig) {
      return;
    }
    this.lastTriggerFileSig = sig;

    const triggers = this.store.readAllTriggers();
    if (triggers.length === 0) return;

    const pending: TurnTriggerEvent[] = [];
    for (const trigger of triggers) {
      const convKey = normalizeConversationKey(trigger.conversationId);
      if (!trigger.eventId || this.handledEventIds.get(convKey) === trigger.eventId) {
        continue;
      }
      this.handledEventIds.set(convKey, trigger.eventId);
      pending.push(trigger);
    }

    if (pending.length === 0) {
      return;
    }

    const config = this.store.readConfig();
    if (!config.autoTrigger) {
      return;
    }
    if (config.mode !== 'subscription' && config.mode !== 'custom_api') {
      return;
    }

    for (const trigger of pending) {
      void this.executeBackgroundPrediction(trigger);
    }
  }

  async triggerManualPrediction(requestedConversationId?: string): Promise<PanelStatePayload> {
    const requestedKey = requestedConversationId?.trim();
    const agyRoot = this.resolveScopedAntigravityRoot();
    const targetConvId =
      requestedKey || (agyRoot ? this.getPanelState().hostFocusedConversationId : undefined);
    let trigger = targetConvId
      ? this.store.readLatestTrigger(targetConvId)
      : this.store.readLatestTrigger();

    if (!trigger && targetConvId) {
      const session = this.store.readSessionStore().sessions[targetConvId];
      const transcriptPath =
        session?.transcriptPath ||
        resolveAntigravityTranscriptPath(targetConvId, { antigravityRoot: agyRoot });
      if (transcriptPath && existsSync(transcriptPath)) {
        trigger = {
          eventId: `manual-${Date.now()}`,
          conversationId: session?.conversationId ?? targetConvId,
          transcriptPath,
          lastUserInput: session?.lastUserInput ?? '',
          cwd: session?.cwd,
          timestamp: new Date().toISOString()
        };
      }
    }

    if (!trigger || !trigger.transcriptPath) {
      const targetKey = requestedKey || this.store.readSessionStore().activeConversationId;
      const prev = this.store.readPredictionState(targetKey);
      this.store.writeSessionPrediction(targetKey, {
        ...prev,
        status: 'error',
        error: '尚未捕获到该会话的对话上下文。请先在主对话中完成至少一轮问答后再试。',
        updatedAt: new Date().toISOString()
      });
      return this.getPanelState(targetKey);
    }

    const convKey = normalizeConversationKey(trigger.conversationId);
    // Mark this trigger as handled so the background poll loop never double-fires and aborts our manual run
    if (trigger.eventId) {
      this.handledEventIds.set(convKey, trigger.eventId);
    }

    await this.executeBackgroundPrediction(trigger);
    return this.getPanelState(convKey);
  }

  async executeBackgroundPrediction(trigger: TurnTriggerEvent): Promise<void> {
    let config = this.store.readConfig();
    const convKey = normalizeConversationKey(trigger.conversationId);

    // Cancel ONLY stale in-flight prediction belonging to this exact conversation
    this.activeAbortControllers.get(convKey)?.abort();
    const controller = new AbortController();
    this.activeAbortControllers.set(convKey, controller);

    const previousSuggestions = this.store.readPredictionState(convKey).suggestions;
    this.store.writeSessionPrediction(
      convKey,
      {
        status: 'generating',
        conversationId: convKey === 'default' ? undefined : convKey,
        transcriptPath: trigger.transcriptPath,
        lastUserInput: trigger.lastUserInput,
        suggestions: previousSuggestions,
        sourceMode: config.mode,
        sourceModel:
          config.mode === 'subscription' ? config.subscription.model : config.customApi.model,
        updatedAt: new Date().toISOString()
      },
      { cwd: trigger.cwd }
    );

    try {
      // For subscription mode, verify agy environment and model list before running
      if (config.mode === 'subscription') {
        if (
          !this.agyStatus.installed ||
          !this.agyStatus.authenticated ||
          this.agyStatus.models.length === 0
        ) {
          const status = await this.refreshAgyStatus();
          if (controller.signal.aborted) return;
          if (!status.installed || !status.authenticated || status.models.length === 0) {
            this.store.writeSessionPrediction(
              convKey,
              {
                status: 'error',
                conversationId: convKey === 'default' ? undefined : convKey,
                transcriptPath: trigger.transcriptPath,
                lastUserInput: trigger.lastUserInput,
                suggestions: previousSuggestions,
                sourceMode: config.mode,
                error: status.message || '未能获取到可用模型列表，请检查 agy CLI 状态后重试。',
                updatedAt: new Date().toISOString()
              },
              { cwd: trigger.cwd, setActive: false }
            );
            return;
          }
        }

        // Re-read config after refreshAgyStatus may have auto-selected models[0]
        config = this.store.readConfig();
        const resolved = resolveSubscriptionModel(config.subscription.model, this.agyStatus.models);
        if (!resolved.model) {
          this.store.writeSessionPrediction(
            convKey,
            {
              status: 'error',
              conversationId: convKey === 'default' ? undefined : convKey,
              transcriptPath: trigger.transcriptPath,
              lastUserInput: trigger.lastUserInput,
              suggestions: previousSuggestions,
              sourceMode: config.mode,
              error: '未能获取到可用模型列表，请刷新模型列表或检查 agy CLI 状态。',
              updatedAt: new Date().toISOString()
            },
            { cwd: trigger.cwd, setActive: false }
          );
          return;
        }
        if (resolved.autoSelected) {
          config = this.store.updateConfig({ subscription: { model: resolved.model } });
          this.store.writeSessionPrediction(
            convKey,
            {
              status: 'generating',
              conversationId: convKey === 'default' ? undefined : convKey,
              transcriptPath: trigger.transcriptPath,
              lastUserInput: trigger.lastUserInput,
              suggestions: previousSuggestions,
              sourceMode: config.mode,
              sourceModel: config.subscription.model,
              updatedAt: new Date().toISOString()
            },
            { cwd: trigger.cwd, setActive: false }
          );
        }
      }

      const messages = extractRecentMessages(
        trigger.transcriptPath,
        config.contextTurns,
        config.maxCharsPerMessage
      );
      if (messages.length === 0 && trigger.lastUserInput.trim()) {
        messages.push({ role: 'user', content: trigger.lastUserInput.trim() });
      }

      const result = await runBackgroundPrediction(messages, config, controller.signal);
      if (controller.signal.aborted) return;

      this.store.writeSessionPrediction(
        convKey,
        {
          status: 'ready',
          conversationId: convKey === 'default' ? undefined : convKey,
          transcriptPath: trigger.transcriptPath,
          lastUserInput: trigger.lastUserInput,
          suggestions: result.suggestions,
          sourceMode: config.mode,
          sourceModel: result.modelUsed,
          latencyMs: result.latencyMs,
          updatedAt: new Date().toISOString()
        },
        { cwd: trigger.cwd, setActive: false }
      );
    } catch (error) {
      if (controller.signal.aborted) return;
      const message = error instanceof Error ? error.message : String(error);
      this.store.writeSessionPrediction(
        convKey,
        {
          status: 'error',
          conversationId: convKey === 'default' ? undefined : convKey,
          transcriptPath: trigger.transcriptPath,
          lastUserInput: trigger.lastUserInput,
          suggestions: previousSuggestions,
          sourceMode: config.mode,
          sourceModel:
            config.mode === 'subscription' ? config.subscription.model : config.customApi.model,
          error: message,
          updatedAt: new Date().toISOString()
        },
        { cwd: trigger.cwd, setActive: false }
      );
    } finally {
      if (this.activeAbortControllers.get(convKey) === controller) {
        this.activeAbortControllers.delete(convKey);
      }
    }
  }
}

export function createMcpServer(service: PromptPredictorService): Server {
  const server = new Server(
    {
      name: 'prompt-predictor',
      version: '0.2.1'
    },
    {
      capabilities: {
        tools: {},
        resources: {}
      }
    }
  );

  server.setRequestHandler(ListResourcesRequestSchema, async () => ({
    resources: [
      {
        uri: PANEL_RESOURCE_URI,
        name: 'Prompt Predictor Side Panel',
        description: 'Interactive next-prompt prediction and editable draft review side panel.',
        mimeType: APP_MIME_TYPE,
        _meta: {
          ui: {
            prefersBorder: false
          }
        }
      }
    ]
  }));

  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    if (request.params.uri !== PANEL_RESOURCE_URI) {
      throw new Error(`Unknown resource URI: ${request.params.uri}`);
    }
    return {
      contents: [
        {
          uri: PANEL_RESOURCE_URI,
          mimeType: APP_MIME_TYPE,
          text: loadPanelHtml(),
          _meta: {
            ui: {
              prefersBorder: false
            }
          }
        }
      ]
    };
  });

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [
      {
        name: 'open_predictor_panel',
        title: 'Prompt Predictor',
        description:
          'Opens the Prompt Predictor side panel showing predicted next-prompt candidates and an editable draft review box.',
        inputSchema: {
          type: 'object',
          properties: {}
        },
        _meta: {
          ui: {
            resourceUri: PANEL_RESOURCE_URI,
            visibility: ['model', 'app']
          },
          'com.google.antigravity/ui': {
            entrypoints: [
              {
                type: 'aux_pane',
                title: 'Prompt Predictor',
                hideFloatingComposer: true
              }
            ]
          }
        }
      },
      {
        name: 'publish_suggestions',
        title: 'Publish Next-Prompt Suggestions',
        description:
          'Used in Mode 1A (built-in panel mode) by the active agent to push predicted next-prompt candidates to the Prompt Predictor side panel for user review and editing.',
        inputSchema: {
          type: 'object',
          properties: {
            suggestions: {
              type: 'array',
              description: 'Predicted next-prompt candidates written from the user perspective.',
              items: {
                type: 'object',
                properties: {
                  label: { type: 'string', description: 'Short 2-6 word intent label.' },
                  prompt: { type: 'string', description: 'Complete editable next user prompt.' },
                  rationale: { type: 'string', description: 'Optional one-sentence rationale.' }
                },
                required: ['label', 'prompt']
              }
            }
          },
          required: ['suggestions']
        },
        _meta: {
          ui: {
            visibility: ['model']
          }
        }
      },
      {
        name: 'get_panel_state',
        title: 'Get Panel State',
        description:
          'Returns redacted configuration, latest predictions (optionally scoped to a specific conversationId), session summaries, and agy preflight status.',
        inputSchema: {
          type: 'object',
          properties: {
            conversationId: { type: 'string' }
          }
        },
        _meta: {
          ui: {
            visibility: ['app']
          }
        }
      },
      {
        name: 'save_config',
        title: 'Save Predictor Config',
        description: 'Updates prediction mode, model selection, custom API credentials, and preferences.',
        inputSchema: {
          type: 'object',
          properties: {
            mode: {
              type: 'string',
              enum: ['builtin_panel', 'builtin_ask_question', 'subscription', 'custom_api']
            },
            autoTrigger: { type: 'boolean' },
            panelCompact: { type: 'boolean' },
            sendShortcut: { type: 'string', enum: ['ctrl_enter', 'enter'] },
            suggestionCount: { type: 'number' },
            contextTurns: { type: 'number' },
            maxCharsPerMessage: { type: 'number' },
            language: { type: 'string', enum: ['auto', 'zh', 'en'] },
            customSystemPrompt: { type: 'string' },
            subscription: {
              type: 'object',
              properties: {
                model: { type: 'string' },
                timeoutMs: { type: 'number' }
              }
            },
            customApi: {
              type: 'object',
              properties: {
                protocol: { type: 'string', enum: ['gemini', 'openai_compatible', 'anthropic'] },
                baseUrl: { type: 'string' },
                apiKey: { type: 'string' },
                clearApiKey: { type: 'boolean' },
                model: { type: 'string' },
                timeoutMs: { type: 'number' }
              }
            }
          }
        },
        _meta: {
          ui: {
            visibility: ['app']
          }
        }
      },
      {
        name: 'check_agy_status',
        title: 'Check agy Environment & Models',
        description:
          'Runs two-stage check for local agy CLI installation and authentication, returning selectable subscription models.',
        inputSchema: {
          type: 'object',
          properties: {}
        },
        _meta: {
          ui: {
            visibility: ['app']
          }
        }
      },
      {
        name: 'trigger_prediction',
        title: 'Run Prediction Now',
        description:
          'Manually triggers background prediction for the selected or most recent conversation turn.',
        inputSchema: {
          type: 'object',
          properties: {
            conversationId: { type: 'string' }
          }
        },
        _meta: {
          ui: {
            visibility: ['app']
          }
        }
      },
      {
        name: 'test_provider_connection',
        title: 'Test Active Provider Connection',
        description: 'Probes the currently configured prediction backend to confirm connectivity.',
        inputSchema: {
          type: 'object',
          properties: {}
        },
        _meta: {
          ui: {
            visibility: ['app']
          }
        }
      },
      {
        name: 'search_workspace_files',
        title: 'Search Workspace Files',
        description:
          'Searches files and directories in the active conversation workspace for @ file mention autocomplete.',
        inputSchema: {
          type: 'object',
          properties: {
            query: { type: 'string' },
            conversationId: { type: 'string' },
            limit: { type: 'number' }
          }
        },
        _meta: {
          ui: {
            visibility: ['app']
          }
        }
      },
      {
        name: 'list_slash_items',
        title: 'List Slash Commands & Skills',
        description:
          'Lists installed Antigravity skills (workspace, global, plugin, built-in) and slash commands for / autocomplete.',
        inputSchema: {
          type: 'object',
          properties: {
            query: { type: 'string' },
            conversationId: { type: 'string' }
          }
        },
        _meta: {
          ui: {
            visibility: ['app']
          }
        }
      },
      {
        name: 'delete_session_predictions',
        title: 'Delete Session Predictions',
        description:
          'Physically deletes persisted prompt predictions and turn trigger state for a specific conversationId from disk.',
        inputSchema: {
          type: 'object',
          properties: {
            conversationId: { type: 'string' }
          },
          required: ['conversationId']
        },
        _meta: {
          ui: {
            visibility: ['app']
          }
        }
      }
    ]
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const name = request.params.name;
    const args = (request.params.arguments ?? {}) as Record<string, unknown>;

    switch (name) {
      case 'open_predictor_panel': {
        // Trigger a fresh agy check asynchronously if never checked yet
        if (!service.getPanelState().agyStatus.checkedAt) {
          await service.refreshAgyStatus();
        }
        const payload = service.getPanelState();
        return {
          content: [
            {
              type: 'text',
              text: formatSuggestionsPlainText(
                payload.prediction.suggestions,
                `Prompt Predictor 面板已就绪（当前模式：${payload.config.mode}）。`
              )
            }
          ],
          structuredContent: payload as unknown as Record<string, unknown>
        };
      }

      case 'publish_suggestions': {
        const rawSuggestions = Array.isArray(args.suggestions)
          ? (args.suggestions as Array<{ label: string; prompt: string; rationale?: string }>)
          : [];
        const payload = service.publishBuiltinSuggestions(rawSuggestions);
        return {
          content: [
            {
              type: 'text',
              text: formatSuggestionsPlainText(
                payload.prediction.suggestions,
                `已将 ${payload.prediction.suggestions.length} 条预测提示词推送至右侧 Prompt Predictor 草稿面板（等待用户审查修改后发送）。`
              )
            }
          ],
          structuredContent: payload as unknown as Record<string, unknown>
        };
      }

      case 'get_panel_state': {
        const conversationId =
          typeof args.conversationId === 'string' ? args.conversationId : undefined;
        const payload = service.getPanelState(conversationId);
        return {
          content: [{ type: 'text', text: JSON.stringify(payload) }],
          structuredContent: payload as unknown as Record<string, unknown>
        };
      }

      case 'save_config': {
        const payload = service.updateConfig(args as ConfigUpdatePatch);
        return {
          content: [{ type: 'text', text: `配置已保存（模式：${payload.config.mode}）。` }],
          structuredContent: payload as unknown as Record<string, unknown>
        };
      }

      case 'check_agy_status': {
        await service.refreshAgyStatus();
        const payload = service.getPanelState();
        return {
          content: [{ type: 'text', text: payload.agyStatus.message }],
          structuredContent: payload as unknown as Record<string, unknown>
        };
      }

      case 'trigger_prediction': {
        const conversationId =
          typeof args.conversationId === 'string' ? args.conversationId : undefined;
        const payload = await service.triggerManualPrediction(conversationId);
        return {
          content: [
            {
              type: 'text',
              text: formatSuggestionsPlainText(
                payload.prediction.suggestions,
                payload.prediction.error
                  ? `预测失败：${payload.prediction.error}`
                  : '已完成手动预测。'
              )
            }
          ],
          structuredContent: payload as unknown as Record<string, unknown>
        };
      }

      case 'test_provider_connection': {
        const config = service.store.readConfig();
        const result = await testActiveProvider(config);
        return {
          content: [{ type: 'text', text: result.message }],
          structuredContent: result as unknown as Record<string, unknown>
        };
      }

      case 'search_workspace_files': {
        const query = typeof args.query === 'string' ? args.query : '';
        const conversationId =
          typeof args.conversationId === 'string' ? args.conversationId : undefined;
        const limit = typeof args.limit === 'number' ? args.limit : 24;
        const payload = service.searchFilesForConversation(query, conversationId, limit);
        return {
          content: [{ type: 'text', text: JSON.stringify(payload) }],
          structuredContent: payload as unknown as Record<string, unknown>
        };
      }

      case 'list_slash_items': {
        const query = typeof args.query === 'string' ? args.query : '';
        const conversationId =
          typeof args.conversationId === 'string' ? args.conversationId : undefined;
        const payload = service.listSlashItemsForConversation(query, conversationId);
        return {
          content: [{ type: 'text', text: JSON.stringify(payload) }],
          structuredContent: payload as unknown as Record<string, unknown>
        };
      }

      case 'delete_session_predictions': {
        const conversationId =
          typeof args.conversationId === 'string' ? args.conversationId.trim() : '';
        if (!conversationId) {
          throw new Error('conversationId is required.');
        }
        const payload = service.deleteSessionPredictions(conversationId);
        return {
          content: [
            {
              type: 'text',
              text: `已删除会话 ${conversationId} 的候选提示词。`
            }
          ],
          structuredContent: payload as unknown as Record<string, unknown>
        };
      }

      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  });

  return server;
}

/**
 * Zero-tool, zero-timer passive MCP server used when spawned inside headless
 * `agy` CLI sessions or recursive predictor workers so no child processes ever fork.
 */
export function createPassiveMcpServer(): Server {
  const server = new Server(
    {
      name: 'prompt-predictor',
      version: '0.2.1'
    },
    {
      capabilities: {
        tools: {},
        resources: {}
      }
    }
  );

  server.setRequestHandler(ListResourcesRequestSchema, async () => ({ resources: [] }));
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [] }));
  server.setRequestHandler(CallToolRequestSchema, async () => ({
    isError: true,
    content: [
      {
        type: 'text',
        text: 'Prompt Predictor is disabled inside headless/internal CLI worker sessions.'
      }
    ]
  }));

  return server;
}

async function main(): Promise<void> {
  const initialParentPid = process.ppid;
  const passive = await shouldRunMcpInPassiveMode(process.env, initialParentPid);

  let service: PromptPredictorService | null = null;
  let server: Server;

  if (passive) {
    server = createPassiveMcpServer();
  } else {
    const dataDir = parseDataDirArg(process.argv.slice(2));
    service = new PromptPredictorService(dataDir, { persistPointer: true });
    service.start();
    server = createMcpServer(service);
  }

  const transport = new StdioServerTransport();
  let shuttingDown = false;
  let parentWatchTimer: ReturnType<typeof setInterval> | null = null;

  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    if (parentWatchTimer) {
      clearInterval(parentWatchTimer);
      parentWatchTimer = null;
    }
    service?.stop(true);
    if (service) {
      cleanupDataDirsOnUninstall(service.store.pathsInfo);
    }
    void server.close().catch(() => {});
    process.exit(0);
  };

  transport.onclose = shutdown;
  process.stdin.on('end', shutdown);
  process.stdin.on('close', shutdown);
  process.stdin.on('error', shutdown);
  process.stdout.on('error', (err: NodeJS.ErrnoException) => {
    if (err?.code === 'EPIPE' || err?.code === 'ERR_STREAM_DESTROYED') {
      shutdown();
    }
  });
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  parentWatchTimer = setInterval(() => {
    if (initialParentPid > 1 && !isPidAlive(initialParentPid)) {
      shutdown();
    }
  }, 10_000);
  parentWatchTimer.unref?.();

  await server.connect(transport);
  process.stdin.resume();
}

const isDirectExecution =
  process.argv[1] &&
  (process.argv[1].endsWith('mcp-server.mjs') || process.argv[1].endsWith('mcp-server.ts'));

if (isDirectExecution) {
  main().catch((err) => {
    process.stderr.write(`prompt-predictor mcp-server fatal error: ${String(err)}\n`);
    process.exit(1);
  });
}
