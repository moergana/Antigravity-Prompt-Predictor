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
import { checkAgyEnvironment, resolveSubscriptionModel } from '../providers/agy-cli-provider.js';
import { runBackgroundPrediction, testActiveProvider } from '../providers/index.js';
import { PluginStore, toPublicConfig } from '../shared/store.js';
import { extractRecentMessages } from '../shared/transcript.js';
import type {
  AgyEnvironmentStatus,
  ConfigUpdatePatch,
  PanelStatePayload,
  PromptSuggestion,
  TurnTriggerEvent
} from '../shared/types.js';

const APP_RESOURCE_URI = 'ui://prompt-predictor/panel.html';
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

export class PromptPredictorService {
  readonly store: PluginStore;
  private agyStatus: AgyEnvironmentStatus = {
    installed: false,
    authenticated: false,
    message: '正在检测本机 agy CLI 安装与登录状态…',
    checkedAt: '',
    models: []
  };
  private agyCheckInFlight: Promise<AgyEnvironmentStatus> | null = null;
  private lastHandledEventId = '';
  private activeAbortController: AbortController | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;

  constructor(explicitDataDir?: string) {
    this.store = new PluginStore(explicitDataDir);
    const existingTrigger = this.store.readLatestTrigger();
    if (existingTrigger?.eventId) {
      this.lastHandledEventId = existingTrigger.eventId;
    }
  }

  start(): void {
    // Perform initial non-blocking two-stage agy check on startup
    void this.refreshAgyStatus();

    // Poll trigger file written by the non-blocking Stop hook (works reliably with atomic renames on Windows)
    this.pollTimer = setInterval(() => {
      this.checkForNewTurnTrigger();
    }, 450);
    this.pollTimer.unref?.();
  }

  stop(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    this.activeAbortController?.abort();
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

  getPanelState(): PanelStatePayload {
    const config = this.store.readConfig();
    const prediction = this.store.readPredictionState();
    const latestTrigger = this.store.readLatestTrigger();
    const hasTranscriptContext = Boolean(
      latestTrigger?.transcriptPath && existsSync(latestTrigger.transcriptPath)
    );

    return {
      config: toPublicConfig(config),
      prediction,
      agyStatus: this.agyStatus,
      hasTranscriptContext
    };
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

    const latestTrigger = this.store.readLatestTrigger();
    this.store.writePredictionState({
      status: 'ready',
      conversationId: conversationId || latestTrigger?.conversationId,
      transcriptPath: latestTrigger?.transcriptPath,
      lastUserInput: latestTrigger?.lastUserInput,
      suggestions,
      sourceMode: 'builtin_panel',
      sourceModel: 'current-main-agent',
      updatedAt: new Date().toISOString()
    });

    return this.getPanelState();
  }

  updateConfig(patch: ConfigUpdatePatch): PanelStatePayload {
    const updated = this.store.updateConfig(patch);
    if (updated.mode === 'subscription') {
      if (!this.agyStatus.checkedAt) {
        void this.refreshAgyStatus();
      } else if (this.agyStatus.models.length > 0) {
        const resolved = resolveSubscriptionModel(updated.subscription.model, this.agyStatus.models);
        if (resolved.autoSelected && resolved.model) {
          this.store.updateConfig({ subscription: { model: resolved.model } });
        }
      }
    }
    return this.getPanelState();
  }

  private checkForNewTurnTrigger(): void {
    const trigger = this.store.readLatestTrigger();
    if (!trigger || !trigger.eventId || trigger.eventId === this.lastHandledEventId) {
      return;
    }
    this.lastHandledEventId = trigger.eventId;

    const config = this.store.readConfig();
    if (!config.autoTrigger) {
      return;
    }
    if (config.mode !== 'subscription' && config.mode !== 'custom_api') {
      return;
    }

    void this.executeBackgroundPrediction(trigger);
  }

  async triggerManualPrediction(): Promise<PanelStatePayload> {
    const trigger = this.store.readLatestTrigger();
    if (!trigger || !trigger.transcriptPath) {
      const prev = this.store.readPredictionState();
      this.store.writePredictionState({
        ...prev,
        status: 'error',
        error: '尚未捕获到对话上下文。请先在主对话中完成至少一轮问答后再试。',
        updatedAt: new Date().toISOString()
      });
      return this.getPanelState();
    }

    // Mark this trigger as handled so the background poll loop never double-fires and aborts our manual run
    if (trigger.eventId) {
      this.lastHandledEventId = trigger.eventId;
    }

    await this.executeBackgroundPrediction(trigger);
    return this.getPanelState();
  }

  async executeBackgroundPrediction(trigger: TurnTriggerEvent): Promise<void> {
    let config = this.store.readConfig();

    // Cancel any previous in-flight prediction when a fresher turn completes
    this.activeAbortController?.abort();
    const controller = new AbortController();
    this.activeAbortController = controller;

    // For subscription mode, verify agy environment and model list before running
    if (config.mode === 'subscription') {
      if (
        !this.agyStatus.installed ||
        !this.agyStatus.authenticated ||
        this.agyStatus.models.length === 0
      ) {
        const status = await this.refreshAgyStatus();
        if (!status.installed || !status.authenticated || status.models.length === 0) {
          this.store.writePredictionState({
            status: 'error',
            conversationId: trigger.conversationId,
            transcriptPath: trigger.transcriptPath,
            lastUserInput: trigger.lastUserInput,
            suggestions: this.store.readPredictionState().suggestions,
            sourceMode: config.mode,
            error: status.message || '未能获取到可用模型列表，请检查 agy CLI 状态后重试。',
            updatedAt: new Date().toISOString()
          });
          return;
        }
      }

      // Re-read config after refreshAgyStatus may have auto-selected models[0]
      config = this.store.readConfig();
      const resolved = resolveSubscriptionModel(config.subscription.model, this.agyStatus.models);
      if (!resolved.model) {
        this.store.writePredictionState({
          status: 'error',
          conversationId: trigger.conversationId,
          transcriptPath: trigger.transcriptPath,
          lastUserInput: trigger.lastUserInput,
          suggestions: this.store.readPredictionState().suggestions,
          sourceMode: config.mode,
          error: '未能获取到可用模型列表，请刷新模型列表或检查 agy CLI 状态。',
          updatedAt: new Date().toISOString()
        });
        return;
      }
      if (resolved.autoSelected) {
        config = this.store.updateConfig({ subscription: { model: resolved.model } });
      }
    }

    const previousSuggestions = this.store.readPredictionState().suggestions;
    this.store.writePredictionState({
      status: 'generating',
      conversationId: trigger.conversationId,
      transcriptPath: trigger.transcriptPath,
      lastUserInput: trigger.lastUserInput,
      suggestions: previousSuggestions,
      sourceMode: config.mode,
      sourceModel:
        config.mode === 'subscription' ? config.subscription.model : config.customApi.model,
      updatedAt: new Date().toISOString()
    });

    try {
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

      this.store.writePredictionState({
        status: 'ready',
        conversationId: trigger.conversationId,
        transcriptPath: trigger.transcriptPath,
        lastUserInput: trigger.lastUserInput,
        suggestions: result.suggestions,
        sourceMode: config.mode,
        sourceModel: result.modelUsed,
        latencyMs: result.latencyMs,
        updatedAt: new Date().toISOString()
      });
    } catch (error) {
      if (controller.signal.aborted) return;
      const message = error instanceof Error ? error.message : String(error);
      this.store.writePredictionState({
        status: 'error',
        conversationId: trigger.conversationId,
        transcriptPath: trigger.transcriptPath,
        lastUserInput: trigger.lastUserInput,
        suggestions: previousSuggestions,
        sourceMode: config.mode,
        sourceModel:
          config.mode === 'subscription' ? config.subscription.model : config.customApi.model,
        error: message,
        updatedAt: new Date().toISOString()
      });
    }
  }
}

export function createMcpServer(service: PromptPredictorService): Server {
  const server = new Server(
    {
      name: 'prompt-predictor',
      version: '0.1.0'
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
        uri: APP_RESOURCE_URI,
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
    if (request.params.uri !== APP_RESOURCE_URI) {
      throw new Error(`Unknown resource URI: ${request.params.uri}`);
    }
    return {
      contents: [
        {
          uri: APP_RESOURCE_URI,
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
            resourceUri: APP_RESOURCE_URI,
            visibility: ['model', 'app']
          },
          'com.google.antigravity/ui': {
            entrypoints: [
              {
                type: 'aux_pane',
                title: 'Prompt Predictor'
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
        description: 'Returns redacted configuration, latest predictions, and agy preflight status.',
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
        description: 'Manually triggers background prediction for the most recent conversation turn.',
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
        const payload = service.getPanelState();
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
        const payload = await service.triggerManualPrediction();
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

      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  });

  return server;
}

async function main(): Promise<void> {
  const dataDir = parseDataDirArg(process.argv.slice(2));
  const service = new PromptPredictorService(dataDir);
  service.start();

  const server = createMcpServer(service);
  const transport = new StdioServerTransport();
  await server.connect(transport);

  process.on('SIGINT', () => {
    service.stop();
    process.exit(0);
  });
  process.on('SIGTERM', () => {
    service.stop();
    process.exit(0);
  });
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
