import { onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import {
  App,
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables
} from '@modelcontextprotocol/ext-apps';
import type {
  ConfigUpdatePatch,
  ListSlashItemsPayload,
  PanelStatePayload,
  PublicPluginConfig,
  SearchFilesPayload,
  SendShortcut
} from '../../../src/shared/types.js';

function normalizeSendShortcut(value: unknown, fallback: SendShortcut = 'ctrl_enter'): SendShortcut {
  return value === 'enter' || value === 'ctrl_enter' ? value : fallback;
}

function mergePublicConfig(
  incoming: Partial<PublicPluginConfig>,
  current: PublicPluginConfig
): PublicPluginConfig {
  return {
    ...INITIAL_STATE.config,
    ...incoming,
    panelCompact:
      typeof incoming.panelCompact === 'boolean' ? incoming.panelCompact : current.panelCompact,
    sendShortcut: normalizeSendShortcut(incoming.sendShortcut, current.sendShortcut),
    subscription: {
      ...INITIAL_STATE.config.subscription,
      ...incoming.subscription
    },
    customApi: {
      ...INITIAL_STATE.config.customApi,
      ...incoming.customApi
    }
  };
}

const INITIAL_STATE: PanelStatePayload = {
  config: {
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
      model: 'gemini-2.5-flash',
      timeoutMs: 20_000,
      hasApiKey: false,
      apiKeyMasked: ''
    }
  },
  prediction: {
    status: 'idle',
    suggestions: []
  },
  agyStatus: {
    installed: false,
    authenticated: false,
    message: '正在检测本机 agy CLI 安装与登录状态…',
    checkedAt: '',
    models: []
  },
  hasTranscriptContext: false,
  activeConversationId: undefined,
  hostFocusedConversationId: undefined,
  sessions: []
};

export function useMcpApp() {
  const connected = ref(false);
  const busy = ref(false);
  const sending = ref(false);
  const canSendMessage = ref(true);
  const canAttachContext = ref(true);
  const pollingPaused = ref(false);
  const pinnedConversationId = ref('');
  const toastMessage = ref('');
  const state = reactive<PanelStatePayload>(structuredClone(INITIAL_STATE));

  let app: App | null = null;
  let pollTimer: number | null = null;
  let toastTimer: number | null = null;
  let pollInFlight = false;
  let lastObservedHostFocusId = '';
  const appliedHostVarKeys = new Set<string>();

  function showToast(msg: string, durationMs = 2400) {
    toastMessage.value = msg;
    if (toastTimer !== null) {
      window.clearTimeout(toastTimer);
    }
    toastTimer = window.setTimeout(() => {
      toastMessage.value = '';
    }, durationMs);
  }

  function applyPayload(payload: unknown, options?: { allowConfigOverwrite?: boolean }) {
    if (!payload || typeof payload !== 'object') return;
    const data = payload as Partial<PanelStatePayload>;
    const canOverwriteConfig = options?.allowConfigOverwrite === true || !pollingPaused.value;
    if (data.config && canOverwriteConfig) {
      const normalized = mergePublicConfig(data.config, state.config);
      if (JSON.stringify(state.config) !== JSON.stringify(normalized)) {
        state.config = normalized;
      }
    }
    if (data.prediction) {
      if (JSON.stringify(state.prediction) !== JSON.stringify(data.prediction)) {
        state.prediction = data.prediction;
      }
    }
    if (data.agyStatus) {
      if (JSON.stringify(state.agyStatus) !== JSON.stringify(data.agyStatus)) {
        state.agyStatus = data.agyStatus;
      }
    }
    if (typeof data.hasTranscriptContext === 'boolean') {
      state.hasTranscriptContext = data.hasTranscriptContext;
    }
    if ('activeConversationId' in data) {
      state.activeConversationId = data.activeConversationId;
    }
    if ('hostFocusedConversationId' in data) {
      const nextHostFocus =
        typeof data.hostFocusedConversationId === 'string' ? data.hostFocusedConversationId : '';
      const hostSwitched = Boolean(
        nextHostFocus && lastObservedHostFocusId && nextHostFocus !== lastObservedHostFocusId
      );
      if (nextHostFocus) {
        lastObservedHostFocusId = nextHostFocus;
      }
      state.hostFocusedConversationId = data.hostFocusedConversationId;
      if (hostSwitched && pinnedConversationId.value && pinnedConversationId.value !== nextHostFocus) {
        // Release stale manual dropdown pin when the user switches conversations in Antigravity
        pinnedConversationId.value = '';
        queueMicrotask(() => {
          void refreshState();
        });
      }
    }
    if (Array.isArray(data.sessions)) {
      if (JSON.stringify(state.sessions) !== JSON.stringify(data.sessions)) {
        state.sessions = data.sessions;
      }
      if (
        pinnedConversationId.value &&
        !data.sessions.some((s) => s.conversationId === pinnedConversationId.value)
      ) {
        pinnedConversationId.value = '';
      }
    }
  }

  function applyThemeFromHost(ctx: ReturnType<App['getHostContext']>) {
    if (!ctx) return;
    if (ctx.theme) {
      applyDocumentTheme(ctx.theme);
    }
    if (ctx.styles?.variables) {
      const nextVars = ctx.styles.variables as Record<string, string | undefined>;
      const root = document.documentElement;
      for (const key of appliedHostVarKeys) {
        if (nextVars[key] === undefined) {
          root.style.removeProperty(key);
          appliedHostVarKeys.delete(key);
        }
      }
      applyHostStyleVariables(ctx.styles.variables);
      for (const [key, value] of Object.entries(nextVars)) {
        if (value !== undefined) {
          appliedHostVarKeys.add(key);
        }
      }
    }
    if (ctx.styles?.css?.fonts) {
      applyHostFonts(ctx.styles.css.fonts);
    }
  }

  async function callTool<T = PanelStatePayload>(
    name: string,
    args: Record<string, unknown> = {}
  ): Promise<T | undefined> {
    if (!app || !connected.value) return undefined;
    const result = await app.callServerTool({ name, arguments: args });
    const structured = result.structuredContent as T | undefined;
    if (structured) {
      return structured;
    }
    const textPart = Array.isArray(result.content)
      ? result.content.find((c) => c.type === 'text' && 'text' in c)
      : undefined;
    if (textPart && 'text' in textPart && typeof textPart.text === 'string') {
      try {
        return JSON.parse(textPart.text) as T;
      } catch {
        return undefined;
      }
    }
    return undefined;
  }

  async function refreshState() {
    if (pollInFlight || !connected.value || pollingPaused.value) return;
    pollInFlight = true;
    try {
      const args = pinnedConversationId.value
        ? { conversationId: pinnedConversationId.value }
        : {};
      const payload = await callTool<PanelStatePayload>('get_panel_state', args);
      if (payload && !pollingPaused.value) {
        applyPayload(payload);
      }
    } catch {
      // Transient polling errors are ignored silently
    } finally {
      pollInFlight = false;
    }
  }

  async function selectSession(conversationId: string): Promise<void> {
    pinnedConversationId.value = conversationId;
    if (!connected.value) return;
    try {
      const args = conversationId ? { conversationId } : {};
      const payload = await callTool<PanelStatePayload>('get_panel_state', args);
      if (payload) {
        applyPayload(payload);
      }
    } catch {
      // Fall back to next poll tick
    }
  }

  function isDocumentHidden(): boolean {
    return typeof document !== 'undefined' && document.visibilityState === 'hidden';
  }

  function schedulePoll() {
    if (pollTimer !== null) {
      window.clearTimeout(pollTimer);
      pollTimer = null;
    }
    if (pollingPaused.value || isDocumentHidden()) {
      return;
    }
    const anyGenerating =
      state.prediction.status === 'generating' ||
      state.sessions.some((s) => s.status === 'generating');
    const interval = anyGenerating ? 750 : 2200;
    pollTimer = window.setTimeout(async () => {
      if (pollingPaused.value || isDocumentHidden()) return;
      await refreshState();
      schedulePoll();
    }, interval);
  }

  function onVisibilityChange() {
    if (isDocumentHidden()) {
      if (pollTimer !== null) {
        window.clearTimeout(pollTimer);
        pollTimer = null;
      }
      return;
    }
    if (connected.value && !pollingPaused.value) {
      void refreshState().finally(() => {
        schedulePoll();
      });
    }
  }

  function setPollingPaused(paused: boolean) {
    pollingPaused.value = paused;
    if (paused) {
      if (pollTimer !== null) {
        window.clearTimeout(pollTimer);
        pollTimer = null;
      }
      return;
    }
    if (connected.value) {
      void refreshState().finally(() => {
        schedulePoll();
      });
    }
  }

  async function saveConfig(
    patch: ConfigUpdatePatch,
    quietOrToast: boolean | string = false
  ): Promise<boolean> {
    busy.value = true;
    try {
      const payload = await callTool<PanelStatePayload>(
        'save_config',
        patch as unknown as Record<string, unknown>
      );
      const staleSendShortcut =
        patch.sendShortcut !== undefined &&
        payload?.config !== undefined &&
        payload.config.sendShortcut !== patch.sendShortcut;
      const stalePanelCompact =
        patch.panelCompact !== undefined &&
        payload?.config !== undefined &&
        payload.config.panelCompact !== patch.panelCompact;

      if (payload) {
        applyPayload(payload, { allowConfigOverwrite: true });
      }
      // Keep the user's chosen UI options active locally even if the running MCP server binary is outdated
      if (patch.sendShortcut !== undefined) {
        state.config.sendShortcut = normalizeSendShortcut(patch.sendShortcut);
      }
      if (patch.panelCompact !== undefined) {
        state.config.panelCompact = Boolean(patch.panelCompact);
      }

      if (staleSendShortcut || stalePanelCompact) {
        showToast('已在当前面板生效；如需持久化保存请重启一次 Prompt Predictor MCP 服务', 4200);
      } else if (typeof quietOrToast === 'string') {
        showToast(quietOrToast);
      } else if (!quietOrToast) {
        showToast('设置已保存并生效');
      }
      return true;
    } catch (error) {
      showToast(`保存失败：${error instanceof Error ? error.message : String(error)}`, 3600);
      return false;
    } finally {
      busy.value = false;
    }
  }

  async function checkAgyStatus(): Promise<void> {
    busy.value = true;
    try {
      const payload = await callTool<PanelStatePayload>('check_agy_status');
      if (payload) {
        applyPayload(payload);
        showToast(
          payload.agyStatus.authenticated && payload.agyStatus.models.length > 0
            ? `agy 已就绪（${payload.agyStatus.models.length} 个模型）`
            : payload.agyStatus.installed
              ? '未能获取到可用模型列表，请检查登录状态或重试'
              : '未检测到本机 agy CLI'
        );
      }
    } catch (error) {
      showToast(`检测失败：${error instanceof Error ? error.message : String(error)}`, 3400);
    } finally {
      busy.value = false;
    }
  }

  async function deleteSession(conversationId: string, title?: string): Promise<boolean> {
    const trimmed = conversationId.trim();
    if (!trimmed || !connected.value) return false;
    busy.value = true;
    try {
      if (pinnedConversationId.value === trimmed) {
        pinnedConversationId.value = '';
      }
      const payload = await callTool<PanelStatePayload>('delete_session_predictions', {
        conversationId: trimmed
      });
      if (payload) {
        applyPayload(payload);
      }
      showToast(
        title ? `已从磁盘删除「${title}」的候选提示词` : '已从磁盘删除该会话的候选提示词'
      );
      return true;
    } catch (error) {
      showToast(`删除失败：${error instanceof Error ? error.message : String(error)}`, 3600);
      return false;
    } finally {
      busy.value = false;
    }
  }

  async function triggerPrediction(): Promise<void> {
    busy.value = true;
    state.prediction.status = 'generating';
    try {
      const targetConvId =
        pinnedConversationId.value || state.activeConversationId || state.hostFocusedConversationId;
      const args = targetConvId ? { conversationId: targetConvId } : {};
      const payload = await callTool<PanelStatePayload>('trigger_prediction', args);
      if (payload) {
        applyPayload(payload);
      }
    } catch (error) {
      state.prediction.status = 'error';
      state.prediction.error = error instanceof Error ? error.message : String(error);
    } finally {
      busy.value = false;
    }
  }

  async function testConnection(): Promise<{ ok: boolean; message: string }> {
    busy.value = true;
    try {
      const result = await callTool<{ ok: boolean; message: string }>('test_provider_connection');
      return result ?? { ok: false, message: '未收到连接探测响应' };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    } finally {
      busy.value = false;
    }
  }

  async function searchWorkspaceFiles(query: string, limit = 24): Promise<SearchFilesPayload> {
    try {
      const conversationId = pinnedConversationId.value || state.activeConversationId;
      const result = await callTool<SearchFilesPayload>('search_workspace_files', {
        query,
        limit,
        ...(conversationId ? { conversationId } : {})
      });
      return result ?? { cwd: '', items: [] };
    } catch {
      return { cwd: '', items: [] };
    }
  }

  async function listSlashItems(query = ''): Promise<ListSlashItemsPayload> {
    try {
      const conversationId = pinnedConversationId.value || state.activeConversationId;
      const result = await callTool<ListSlashItemsPayload>('list_slash_items', {
        query,
        ...(conversationId ? { conversationId } : {})
      });
      return result ?? { items: [] };
    } catch {
      return { items: [] };
    }
  }

  async function sendMessage(text: string): Promise<boolean> {
    const trimmed = text.trim();
    if (!trimmed || !app || !connected.value) return false;
    sending.value = true;
    try {
      const res = await app.sendMessage({
        role: 'user',
        content: [{ type: 'text', text: trimmed }]
      });
      if (res?.isError) {
        showToast('发送消息被宿主拒绝，请使用“复制”粘贴到输入框。', 3400);
        return false;
      }
      showToast('已发送到主对话');
      return true;
    } catch (error) {
      showToast(`发送失败：${error instanceof Error ? error.message : String(error)}`, 3600);
      return false;
    } finally {
      sending.value = false;
    }
  }

  async function attachAsContext(text: string): Promise<boolean> {
    const trimmed = text.trim();
    if (!trimmed || !app || !connected.value) return false;
    try {
      await app.updateModelContext({
        content: [
          {
            type: 'text',
            text: trimmed,
            _meta: {
              'com.google.antigravity/ui': {
                label: '预测草稿',
                description: trimmed.slice(0, 140)
              }
            }
          } as { type: 'text'; text: string }
        ]
      });
      showToast('已附为下一条消息的上下文胶囊');
      return true;
    } catch (error) {
      showToast(`挂载失败：${error instanceof Error ? error.message : String(error)}`, 3200);
      return false;
    }
  }

  onMounted(async () => {
    document.addEventListener('visibilitychange', onVisibilityChange);
    app = new App({ name: 'Prompt Predictor', version: '0.2.1' }, {});

    app.ontoolresult = (result) => {
      if (result.structuredContent) {
        applyPayload(result.structuredContent);
      }
    };

    app.onhostcontextchanged = (ctx) => {
      applyThemeFromHost(ctx);
    };

    try {
      await app.connect();
      connected.value = true;
      applyThemeFromHost(app.getHostContext());

      const caps = app.getHostCapabilities();
      canSendMessage.value = caps?.message !== undefined ? Boolean(caps.message) : true;
      canAttachContext.value =
        caps?.updateModelContext !== undefined ? Boolean(caps.updateModelContext) : true;

      await refreshState();
      if (!state.agyStatus.checkedAt) {
        void checkAgyStatus();
      }
      schedulePoll();
    } catch (error) {
      state.prediction.status = 'error';
      state.prediction.error = `无法连接到 Antigravity 宿主：${error instanceof Error ? error.message : String(error)}`;
    }
  });

  onBeforeUnmount(() => {
    document.removeEventListener('visibilitychange', onVisibilityChange);
    if (pollTimer !== null) window.clearTimeout(pollTimer);
    if (toastTimer !== null) window.clearTimeout(toastTimer);
  });

  return {
    connected,
    busy,
    sending,
    canSendMessage,
    canAttachContext,
    pollingPaused,
    pinnedConversationId,
    toastMessage,
    state,
    showToast,
    setPollingPaused,
    selectSession,
    deleteSession,
    refreshState,
    saveConfig,
    checkAgyStatus,
    triggerPrediction,
    testConnection,
    searchWorkspaceFiles,
    listSlashItems,
    sendMessage,
    attachAsContext
  };
}
