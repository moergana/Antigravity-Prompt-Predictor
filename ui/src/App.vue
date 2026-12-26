<template>
  <div class="pp-shell">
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
      :can-send-message="canSendMessage"
      :can-attach-context="canAttachContext"
      :config="state.config"
      :agy-status="state.agyStatus"
      @send="handleConfirmSend"
      @attach="attachAsContext"
      @copied="showToast('已复制草稿，可直接粘贴到原生输入框')"
      @select-subscription-model="handleQuickSelectSubscriptionModel"
      @switch-mode="handleQuickSwitchMode"
      @recheck-agy="checkAgyStatus"
      @open-settings="showSettings = true"
    />

    <div v-if="toastMessage" class="pp-toast">{{ toastMessage }}</div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { PredictorMode, PromptSuggestion } from '../../src/shared/types.js';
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
  toastMessage,
  state,
  showToast,
  setPollingPaused,
  saveConfig,
  checkAgyStatus,
  triggerPrediction,
  testConnection,
  sendMessage,
  attachAsContext
} = useMcpApp();

const showSettings = ref(false);
const draftText = ref('');
const selectedSuggestionId = ref('');
const draftEditorRef = ref<InstanceType<typeof DraftEditor> | null>(null);

watch(showSettings, (isOpen) => {
  setPollingPaused(isOpen);
});

const canManualTrigger = computed(
  () => state.config.mode === 'subscription' || state.config.mode === 'custom_api'
);

const activeModeBadge = computed(() => {
  switch (state.config.mode) {
    case 'subscription':
      return `模式 2 · 订阅`;
    case 'builtin_panel':
      return `模式 1A · 内置`;
    case 'builtin_ask_question':
      return `模式 1B · 原生卡片`;
    case 'custom_api':
      return `模式 3 · ${state.config.customApi.protocol === 'gemini' ? 'Gemini' : state.config.customApi.protocol === 'anthropic' ? 'Anthropic' : '自定义 API'}`;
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
    subscription: '模式 2 · 订阅模型',
    builtin_panel: '模式 1A · 内置侧边栏',
    builtin_ask_question: '模式 1B · 原生卡片',
    custom_api: '模式 3 · 自定义 API'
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

.pp-main {
  flex: 1;
  overflow-y: auto;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 12px;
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
