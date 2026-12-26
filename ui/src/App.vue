<template>
  <div class="pp-shell" :class="{ 'is-compact': state.config.panelCompact && !showSettings }">
    <div class="pp-top-deck">
      <header class="pp-header">
        <div class="pp-header-left">
          <div class="pp-brand" :class="{ 'is-generating': isGenerating }">
            <span class="pp-brand-mark" aria-hidden="true">
              <AppIcon name="sparkles" :size="13" :stroke-width="1.75" />
            </span>
            <span class="pp-brand-name">Prompt Predictor</span>
          </div>
          <span
            class="pp-status-pill"
            :class="{ 'is-generating': isGenerating, 'pp-mode-pill': !isGenerating }"
          >
            <span v-if="isGenerating" class="pp-live-dot" aria-hidden="true"></span>
            {{ isGenerating ? '预测中' : activeModeBadge }}
          </span>
        </div>

        <div class="pp-header-actions">
          <button
            v-if="!showSettings"
            type="button"
            class="pp-icon-btn pp-auto-btn"
            :class="{ 'is-active': state.config.autoTrigger }"
            :disabled="busy"
            :aria-pressed="state.config.autoTrigger ? 'true' : 'false'"
            :title="state.config.autoTrigger ? '每轮回复后自动预测（点击切换为手动）' : '已关闭自动预测（点击开启）'"
            @click="toggleAutoTrigger"
          >
            <span class="pp-auto-dot" :class="{ 'is-on': state.config.autoTrigger }" aria-hidden="true"></span>
            <span class="pp-btn-text">自动</span>
          </button>

          <button
            v-if="!showSettings"
            type="button"
            class="pp-icon-btn"
            :class="{ 'is-active': state.config.panelCompact }"
            :disabled="busy"
            :aria-pressed="state.config.panelCompact ? 'true' : 'false'"
            :title="state.config.panelCompact ? '当前为精简布局（点击切换标准）' : '当前为标准布局（点击切换精简）'"
            @click="togglePanelCompact"
          >
            <AppIcon :name="state.config.panelCompact ? 'compact' : 'standard'" :size="13" />
          </button>

          <button
            v-if="!showSettings && canManualTrigger"
            type="button"
            class="pp-icon-btn"
            :disabled="busy || isGenerating"
            :title="isGenerating ? '正在预测下一句提示词…' : '结合最近对话立即预测'"
            :aria-label="isGenerating ? '正在预测' : '立即预测'"
            @click="triggerPrediction"
          >
            <span :class="{ 'pp-spinning': isGenerating }">
              <AppIcon name="refresh" :size="13" />
            </span>
          </button>

          <button
            type="button"
            class="pp-icon-btn pp-settings-btn"
            :class="{ 'is-active': showSettings }"
            :title="showSettings ? '返回预测面板' : '打开插件设置'"
            @click="showSettings = !showSettings"
          >
            <AppIcon
              :name="showSettings ? 'arrow-left' : 'settings'"
              :size="13"
              :class="{ 'pp-gear-icon': !showSettings }"
            />
            <span v-if="showSettings" class="pp-btn-text">返回</span>
          </button>
        </div>
      </header>

      <!-- Compact dropdown session selector (shown whenever at least 1 saved session exists) -->
      <Transition name="pp-collapse">
        <SessionBar
          v-if="!showSettings && state.sessions.length > 0"
          :sessions="state.sessions"
          :active-conversation-id="state.activeConversationId"
          :host-focused-conversation-id="state.hostFocusedConversationId"
          :show-follow-latest="showFollowLatestBtn"
          :busy="busy"
          @select="handleSelectSession"
          @delete="handleDeleteSession"
        />
      </Transition>
    </div>

    <main class="pp-main">
      <Transition name="pp-view" mode="out-in">
        <SettingsView
          v-if="showSettings"
          key="settings"
          :config="state.config"
          :agy-status="state.agyStatus"
          :busy="busy"
          :on-save="(patch) => saveConfig(patch)"
          :on-test="testConnection"
          @close="showSettings = false"
          @recheck-agy="checkAgyStatus"
        />

        <div v-else key="panel" class="pp-panel-stage">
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
        </div>
      </Transition>
    </main>

    <Transition name="pp-dock">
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
        :flash-tick="draftFlashTick"
        :active-conversation-id="state.activeConversationId"
        :on-search-files="searchWorkspaceFiles"
        :on-list-slash-items="listSlashItems"
        @send="handleConfirmSend"
        @attach="attachAsContext"
        @copied="showToast('已复制草稿，可直接粘贴到原生输入框')"
        @toggle-send-shortcut="toggleSendShortcut"
        @select-subscription-model="handleQuickSelectSubscriptionModel"
        @switch-mode="handleQuickSwitchMode"
        @recheck-agy="checkAgyStatus"
        @open-settings="showSettings = true"
      />
    </Transition>

    <Transition name="pp-toast">
      <div v-if="toastMessage" class="pp-toast" role="status" aria-live="polite">
        <span class="pp-toast-dot" aria-hidden="true"></span>
        <span class="pp-toast-text">{{ toastMessage }}</span>
      </div>
    </Transition>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import type {
  ConversationSessionSummary,
  PredictorMode,
  PromptSuggestion
} from '../../src/shared/types.js';
import AgyBanner from './components/AgyBanner.vue';
import AppIcon from './components/AppIcon.vue';
import DraftEditor from './components/DraftEditor.vue';
import SessionBar from './components/SessionBar.vue';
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
  deleteSession,
  saveConfig,
  checkAgyStatus,
  triggerPrediction,
  testConnection,
  searchWorkspaceFiles,
  listSlashItems,
  sendMessage,
  attachAsContext
} = useMcpApp();

const showSettings = ref(false);
const draftText = ref('');
const draftsBySession = reactive<Record<string, string>>({});
const selectedSuggestionId = ref('');
const draftFlashTick = ref(0);
const draftEditorRef = ref<InstanceType<typeof DraftEditor> | null>(null);

const isGenerating = computed(() => state.prediction.status === 'generating');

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
    if (nextId !== prevId) {
      draftText.value = nextId ? (draftsBySession[nextId] ?? '') : '';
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

const showFollowLatestBtn = computed(() => {
  if (!pinnedConversationId.value) return false;
  const targetHost = state.hostFocusedConversationId || state.sessions[0]?.conversationId;
  return Boolean(targetHost && targetHost !== pinnedConversationId.value);
});

async function handleSelectSession(conversationId: string) {
  await selectSession(conversationId);
}

async function handleDeleteSession(session: ConversationSessionSummary) {
  const wasActive = state.activeConversationId === session.conversationId;
  const ok = await deleteSession(session.conversationId, session.title);
  if (ok) {
    delete draftsBySession[session.conversationId];
    if (wasActive) {
      draftText.value = '';
      selectedSuggestionId.value = '';
    }
  }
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
  draftFlashTick.value += 1;
  draftEditorRef.value?.focusEditor();
}

function handleAppendSuggestion(item: PromptSuggestion) {
  selectedSuggestionId.value = item.id;
  draftText.value = draftText.value.trim()
    ? `${draftText.value.trim()}\n${item.prompt}`
    : item.prompt;
  draftFlashTick.value += 1;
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
  const target = event.target as HTMLElement | null;
  const tag = target?.tagName;
  if (
    tag === 'TEXTAREA' ||
    tag === 'INPUT' ||
    tag === 'SELECT' ||
    target?.isContentEditable ||
    target?.closest?.('[contenteditable="true"]')
  ) {
    return;
  }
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
  padding: 8px 10px 10px;
  gap: 8px;
  background: var(--pp-canvas);
  overflow: hidden;
  position: relative;
}

.pp-top-deck {
  display: flex;
  flex-direction: column;
  gap: 6px;
  flex-shrink: 0;
}

.pp-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 9px;
  border-radius: var(--pp-radius-md);
  border: 1px solid var(--pp-hairline);
  background: var(--pp-card);
  box-shadow: var(--pp-card-shadow);
  flex-shrink: 0;
  min-width: 0;
}

.pp-header-left {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  flex: 1;
}

.pp-brand {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.pp-brand-mark {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border-radius: var(--pp-radius-sm);
  background: var(--pp-accent-soft);
  color: var(--pp-accent-text);
  flex-shrink: 0;
  transition:
    background-color var(--pp-dur-fast) var(--pp-ease-modern),
    transform var(--pp-dur-normal) var(--pp-ease-modern);
}

.pp-brand.is-generating .pp-brand-mark {
  background: var(--pp-accent-soft-hover);
}

@media (prefers-reduced-motion: no-preference) {
  .pp-brand.is-generating .pp-brand-mark {
    animation: pp-pulse-dot 1.4s ease-in-out infinite;
  }
}

.pp-brand-name {
  font-size: 12.5px;
  font-weight: 700;
  letter-spacing: -0.01em;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.pp-status-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 7px;
  border-radius: var(--pp-radius-pill);
  font-size: 11px;
  font-weight: 600;
  background: var(--pp-fill-subtle);
  color: var(--pp-text-secondary);
  white-space: nowrap;
  flex-shrink: 0;
  transition:
    background-color var(--pp-dur-fast) var(--pp-ease-modern),
    color var(--pp-dur-fast) var(--pp-ease-modern);
}

.pp-status-pill.is-generating {
  background: var(--pp-accent-soft);
  color: var(--pp-accent-text);
}

.pp-live-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--pp-accent);
  flex-shrink: 0;
}

@media (prefers-reduced-motion: no-preference) {
  .pp-live-dot {
    animation: pp-pulse-dot 1.1s ease-in-out infinite;
  }
}

.pp-header-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.pp-auto-btn {
  padding: 0 8px;
}

.pp-auto-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--pp-text-tertiary);
  flex-shrink: 0;
  transition:
    background-color var(--pp-dur-fast) var(--pp-ease-modern),
    box-shadow var(--pp-dur-fast) var(--pp-ease-modern),
    transform var(--pp-dur-fast) var(--pp-ease-modern);
}

.pp-auto-dot.is-on {
  background: var(--pp-accent);
  box-shadow: 0 0 0 2.5px var(--pp-accent-soft);
}

.pp-trigger-btn {
  padding: 0 8px;
}

.pp-btn-text {
  font-size: 11.5px;
  line-height: 1;
}

.pp-settings-btn :deep(.pp-gear-icon) {
  transition: transform 260ms var(--pp-ease-modern);
}

.pp-settings-btn:hover :deep(.pp-gear-icon) {
  transform: rotate(38deg);
}

@media (max-width: 420px) {
  .pp-mode-pill {
    display: none;
  }
}

.pp-main {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 1px 2px 2px 0;
  display: flex;
  flex-direction: column;
}

.pp-panel-stage {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-height: 0;
}

/* Compact layout */
.pp-shell.is-compact {
  padding: 6px 8px 8px;
  gap: 6px;
}

.pp-shell.is-compact .pp-header {
  padding: 4px 7px;
}

.pp-shell.is-compact .pp-panel-stage {
  gap: 6px;
}

/* Draft dock enter/leave transition */
.pp-dock-enter-active,
.pp-dock-leave-active {
  transition:
    opacity 190ms var(--pp-ease-modern),
    transform 210ms var(--pp-ease-modern);
}

.pp-dock-enter-from,
.pp-dock-leave-to {
  opacity: 0;
  transform: translate3d(0, 8px, 0);
}

/* Floating Toast (Usage Monitor elevated style) */
.pp-toast {
  position: fixed;
  left: 50%;
  bottom: 14px;
  transform: translate3d(-50%, 0, 0);
  display: inline-flex;
  align-items: center;
  gap: 7px;
  max-width: calc(100vw - 24px);
  padding: 7px 12px;
  border-radius: var(--pp-radius-md);
  border: 1px solid var(--pp-hairline-strong);
  background: var(--pp-card);
  color: var(--pp-text);
  font-size: 12px;
  font-weight: 500;
  box-shadow: var(--pp-shadow-toast);
  z-index: 45;
  pointer-events: none;
}

.pp-toast-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--pp-accent);
  flex-shrink: 0;
}

.pp-toast-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

@media (prefers-reduced-motion: reduce) {
  .pp-settings-btn:hover :deep(.pp-gear-icon),
  .pp-dock-enter-from,
  .pp-dock-leave-to {
    transform: none;
  }
}
</style>
