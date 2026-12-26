<template>
  <div class="pp-shell" :class="{ 'is-compact': state.config.panelCompact && !showSettings }">
    <header class="pp-header">
      <div class="pp-header-left">
        <div class="pp-brand">
          <span class="pp-brand-dot"></span>
          <span class="pp-brand-name">Prompt Predictor</span>
        </div>
        <span class="pp-badge">{{ activeModeBadge }}</span>
      </div>

      <div class="pp-header-actions">
        <button
          v-if="!showSettings"
          class="pp-btn pp-btn-sm"
          :class="{ 'is-on': state.config.autoTrigger }"
          :disabled="busy"
          title="切换每轮回复后是否自动预测"
          @click="toggleAutoTrigger"
        >
          {{ state.config.autoTrigger ? '自动: 开' : '自动: 关' }}
        </button>
        <button
          v-if="!showSettings"
          class="pp-btn pp-btn-sm"
          :class="{ 'is-on': state.config.panelCompact }"
          :disabled="busy"
          title="切换右侧边栏的精简 / 标准布局"
          @click="togglePanelCompact"
        >
          {{ state.config.panelCompact ? '精简' : '标准' }}
        </button>
        <button
          v-if="!showSettings && canManualTrigger"
          class="pp-btn pp-btn-sm"
          :disabled="busy || state.prediction.status === 'generating'"
          @click="triggerPrediction"
        >
          立即预测
        </button>
        <button class="pp-btn pp-btn-sm" @click="showSettings = !showSettings">
          {{ showSettings ? '返回面板' : '设置' }}
        </button>
      </div>
    </header>

    <!-- Compact multi-session switcher bar (only shown when 2+ conversations exist) -->
    <nav
      v-if="!showSettings && state.sessions.length > 1"
      class="pp-session-bar"
      aria-label="切换对话会话"
    >
      <button
        v-if="showFollowLatestBtn"
        type="button"
        class="pp-session-pill pp-session-latest"
        title="恢复自动跟随最新触发的对话"
        @click="handleSelectSession('')"
      >
        最新
      </button>
      <button
        v-for="session in state.sessions"
        :key="session.conversationId"
        type="button"
        class="pp-session-pill"
        :class="{ 'is-active': state.activeConversationId === session.conversationId }"
        :title="sessionTooltip(session)"
        @click="handleSelectSession(session.conversationId)"
      >
        <span class="pp-session-dot" :class="sessionDotClass(session.status)" aria-hidden="true"></span>
        <span class="pp-session-title">{{ session.title }}</span>
        <span v-if="session.suggestionCount > 0" class="pp-session-count">
          {{ session.suggestionCount }}
        </span>
      </button>
    </nav>

    <main class="pp-main">
      <SettingsView
        v-if="showSettings"
        :config="state.config"
        :agy-status="state.agyStatus"
        :busy="busy"
        :on-save="(patch) => saveConfig(patch)"
        :on-test="testConnection"
        @close="showSettings = false"
        @recheck-agy="checkAgyStatus"
      />

      <template v-else>
        <AgyBanner
          :mode="state.config.mode"
          :agy-status="state.agyStatus"
          :busy="busy"
          @recheck="checkAgyStatus"
          @switch-builtin="switchToBuiltinPanel"
          @open-custom-api="openCustomApiSettings"
        />

        <SuggestionList
          :prediction="state.prediction"
          :selected-id="selectedSuggestionId"
          :mode="state.config.mode"
          :has-transcript-context="state.hasTranscriptContext"
          :busy="busy"
          :compact="state.config.panelCompact"
          @select="handleSelectSuggestion"
          @append="handleAppendSuggestion"
          @retry="triggerPrediction"
          @open-settings="showSettings = true"
        />
      </template>
    </main>

    <DraftEditor
      v-if="!showSettings"
      ref="draftEditorRef"
      v-model="draftText"
      :sending="sending"
      :busy="busy"
      :compact="state.config.panelCompact"
      :send-shortcut="state.config.sendShortcut"
      :can-send-message="canSendMessage"
      :can-attach-context="canAttachContext"
      :config="state.config"
      :agy-status="state.agyStatus"
      @send="handleConfirmSend"
      @attach="attachAsContext"
      @copied="showToast('已复制草稿，可直接粘贴到原生输入框')"
      @toggle-send-shortcut="toggleSendShortcut"
      @select-subscription-model="handleQuickSelectSubscriptionModel"
      @switch-mode="handleQuickSwitchMode"
      @recheck-agy="checkAgyStatus"
      @open-settings="showSettings = true"
    />

    <div v-if="toastMessage" class="pp-toast">{{ toastMessage }}</div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import type {
  ConversationSessionSummary,
  PredictionStatus,
  PredictorMode,
  PromptSuggestion
} from '../../src/shared/types.js';
import AgyBanner from './components/AgyBanner.vue';
import DraftEditor from './components/DraftEditor.vue';
import SettingsView from './components/SettingsView.vue';
import SuggestionList from './components/SuggestionList.vue';
import { useMcpApp } from './composables/useMcpApp.js';

const {
  busy,
  sending,
  canSendMessage,
  canAttachContext,
  pinnedConversationId,
  toastMessage,
  state,
  showToast,
  setPollingPaused,
  selectSession,
  saveConfig,
  checkAgyStatus,
  triggerPrediction,
  testConnection,
  sendMessage,
  attachAsContext
} = useMcpApp();

const showSettings = ref(false);
const draftText = ref('');
const draftsBySession = reactive<Record<string, string>>({});
const selectedSuggestionId = ref('');
const draftEditorRef = ref<InstanceType<typeof DraftEditor> | null>(null);

watch(showSettings, (isOpen) => {
  setPollingPaused(isOpen);
});

// Preserve unsent draft text independently for each conversation session
watch(
  () => state.activeConversationId,
  (nextId, prevId) => {
    if (prevId && prevId !== nextId) {
      draftsBySession[prevId] = draftText.value;
    }
    if (nextId && nextId !== prevId) {
      draftText.value = draftsBySession[nextId] ?? '';
      selectedSuggestionId.value = '';
    }
  }
);

watch(draftText, (val) => {
  const key = state.activeConversationId;
  if (key) {
    draftsBySession[key] = val;
  }
});

const showFollowLatestBtn = computed(
  () =>
    Boolean(pinnedConversationId.value) &&
    state.sessions.length > 1 &&
    state.sessions[0]?.conversationId !== pinnedConversationId.value
);

function sessionDotClass(status: PredictionStatus): string {
  if (status === 'generating') return 'is-busy';
  if (status === 'ready') return 'is-ok';
  if (status === 'error') return 'is-err';
  return 'is-idle';
}

function sessionTooltip(session: ConversationSessionSummary): string {
  const statusMap: Record<PredictionStatus, string> = {
    idle: '待预测',
    generating: '预测中…',
    ready: `已就绪（${session.suggestionCount} 条）`,
    error: '预测失败'
  };
  return [
    `${session.title} · ${statusMap[session.status]}`,
    session.cwd ? `目录：${session.cwd}` : ''
  ]
    .filter(Boolean)
    .join('\n');
}

async function handleSelectSession(conversationId: string) {
  await selectSession(conversationId);
}

const canManualTrigger = computed(
  () => state.config.mode === 'subscription' || state.config.mode === 'custom_api'
);

const activeModeBadge = computed(() => {
  switch (state.config.mode) {
    case 'subscription':
      return '订阅模型';
    case 'builtin_panel':
      return '侧边栏推送';
    case 'builtin_ask_question':
      return '原生卡片';
    case 'custom_api':
      return state.config.customApi.protocol === 'gemini'
        ? 'Gemini API'
        : state.config.customApi.protocol === 'anthropic'
          ? 'Anthropic API'
          : '自定义 API';
  }
});

function handleSelectSuggestion(item: PromptSuggestion) {
  selectedSuggestionId.value = item.id;
  draftText.value = item.prompt;
  draftEditorRef.value?.focusEditor();
}

function handleAppendSuggestion(item: PromptSuggestion) {
  selectedSuggestionId.value = item.id;
  draftText.value = draftText.value.trim()
    ? `${draftText.value.trim()}\n${item.prompt}`
    : item.prompt;
  draftEditorRef.value?.focusEditor();
}

async function handleConfirmSend(text: string) {
  const ok = await sendMessage(text);
  if (ok) {
    draftText.value = '';
    selectedSuggestionId.value = '';
  }
}

async function toggleAutoTrigger() {
  await saveConfig({ autoTrigger: !state.config.autoTrigger }, true);
  showToast(state.config.autoTrigger ? '已开启每轮自动预测' : '已切换为手动触发预测');
}

async function togglePanelCompact() {
  const next = !state.config.panelCompact;
  await saveConfig(
    { panelCompact: next },
    next ? '已切换为侧边栏精简布局' : '已恢复侧边栏标准布局'
  );
}

async function toggleSendShortcut() {
  const next = state.config.sendShortcut === 'enter' ? 'ctrl_enter' : 'enter';
  await saveConfig(
    { sendShortcut: next },
    next === 'enter'
      ? '发送快捷键已切换为 Enter（Shift+Enter 换行）'
      : '发送快捷键已切换为 Ctrl+Enter（Enter 换行）'
  );
}

async function switchToBuiltinPanel() {
  await saveConfig({ mode: 'builtin_panel' });
}

async function openCustomApiSettings() {
  await saveConfig({ mode: 'custom_api' }, true);
  showSettings.value = true;
}

async function handleQuickSelectSubscriptionModel(modelId: string) {
  const ok = await saveConfig(
    {
      mode: 'subscription',
      subscription: { model: modelId }
    },
    true
  );
  if (ok) {
    const matched = state.agyStatus.models.find((m) => m.id === modelId);
    showToast(`已切换模型：${matched?.label ?? modelId}`);
  }
}

async function handleQuickSwitchMode(mode: PredictorMode) {
  const ok = await saveConfig({ mode }, true);
  if (!ok) return;
  if (mode === 'subscription' && !state.agyStatus.checkedAt) {
    void checkAgyStatus();
  }
  const labels: Record<PredictorMode, string> = {
    subscription: '订阅账号模型（agy CLI）',
    builtin_panel: '主对话生成 → 侧边栏草稿箱',
    builtin_ask_question: '主对话生成 → 原生选择卡片',
    custom_api: '自定义外部 API'
  };
  showToast(`已切换至 ${labels[mode]}`);
}

function onGlobalKeydown(event: KeyboardEvent) {
  if (showSettings.value) return;
  const tag = (event.target as HTMLElement | null)?.tagName;
  if (tag === 'TEXTAREA' || tag === 'INPUT' || tag === 'SELECT') return;
  const digit = Number(event.key);
  if (digit >= 1 && digit <= state.prediction.suggestions.length) {
    const item = state.prediction.suggestions[digit - 1];
    if (item) {
      event.preventDefault();
      handleSelectSuggestion(item);
    }
  }
}

onMounted(() => {
  window.addEventListener('keydown', onGlobalKeydown);
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onGlobalKeydown);
});
</script>

<style scoped>
.pp-shell {
  display: flex;
  flex-direction: column;
  height: 100%;
  width: 100%;
  overflow: hidden;
  position: relative;
}

.pp-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 9px 12px;
  border-bottom: 1px solid var(--pp-border);
  background: var(--pp-surface);
  flex-shrink: 0;
  flex-wrap: wrap;
}

.pp-header-left {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.pp-brand {
  display: flex;
  align-items: center;
  gap: 6px;
}

.pp-brand-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--pp-accent);
}

.pp-brand-name {
  font-size: 13px;
  font-weight: 700;
}

.pp-header-actions {
  display: flex;
  align-items: center;
  gap: 5px;
}

.pp-header-actions .is-on {
  border-color: var(--pp-accent);
  color: var(--pp-accent-text);
  background: var(--pp-accent-bg);
}

.pp-session-bar {
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 6px 10px;
  border-bottom: 1px solid var(--pp-border-soft);
  background: var(--pp-bg);
  overflow-x: auto;
  flex-shrink: 0;
  scrollbar-width: thin;
}

.pp-session-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 8px;
  border-radius: 999px;
  border: 1px solid var(--pp-border);
  background: var(--pp-surface);
  color: var(--pp-text-secondary);
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  max-width: 170px;
  flex-shrink: 0;
  transition: background 0.14s ease, border-color 0.14s ease, color 0.14s ease;
}

.pp-session-pill:hover {
  background: var(--pp-surface-alt);
  color: var(--pp-text);
}

.pp-session-pill.is-active {
  background: var(--pp-accent-bg);
  border-color: var(--pp-accent-border);
  color: var(--pp-accent-text);
  font-weight: 600;
}

.pp-session-latest {
  border-style: dashed;
  color: var(--pp-accent-text);
  border-color: var(--pp-accent-border);
}

.pp-session-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex-shrink: 0;
  background: var(--pp-text-tertiary);
}

.pp-session-dot.is-ok {
  background: var(--pp-success-text);
}

.pp-session-dot.is-busy {
  background: var(--pp-accent);
  animation: pp-pulse 1.1s ease-in-out infinite;
}

.pp-session-dot.is-err {
  background: var(--pp-danger-text);
}

.pp-session-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pp-session-count {
  padding: 0 4px;
  border-radius: 999px;
  background: var(--pp-surface-alt);
  color: var(--pp-text-secondary);
  font-size: 10px;
  line-height: 1.4;
}

.pp-main {
  flex: 1;
  overflow-y: auto;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.pp-shell.is-compact .pp-header {
  padding: 6px 10px;
}

.pp-shell.is-compact .pp-main {
  padding: 8px 10px;
  gap: 8px;
}

.pp-toast {
  position: fixed;
  left: 50%;
  bottom: 14px;
  transform: translateX(-50%);
  padding: 7px 13px;
  border-radius: 8px;
  background: var(--pp-inverse-bg);
  color: var(--pp-inverse-text);
  font-size: 12px;
  font-weight: 500;
  box-shadow: var(--pp-shadow-popover);
  z-index: 40;
  pointer-events: none;
}
</style>
