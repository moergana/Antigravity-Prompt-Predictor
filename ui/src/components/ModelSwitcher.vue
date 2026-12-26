<template>
  <div class="ms-root">
    <button
      :id="triggerId"
      ref="triggerRef"
      type="button"
      class="ms-trigger"
      :class="{
        'is-open': isOpen,
        'is-error': hasModelListError,
        'is-loading': isCheckingModels
      }"
      :popovertarget="popoverId"
      :aria-expanded="isOpen ? 'true' : 'false'"
      :aria-controls="popoverId"
      :title="triggerTooltip"
      @click="handleFallbackToggle"
    >
      <span class="ms-dot" :class="dotStateClass" aria-hidden="true"></span>
      <span class="ms-trigger-text">{{ triggerLabel }}</span>
      <span class="ms-chevron" aria-hidden="true">▾</span>
    </button>

    <div
      :id="popoverId"
      ref="popoverRef"
      popover="auto"
      role="dialog"
      aria-label="快捷切换预测模型"
      class="ms-popover"
      :class="{ 'is-fallback-open': !supportsNativePopover && isOpen }"
      @toggle="onPopoverToggle"
    >
      <div class="ms-pop-head">
        <span class="ms-pop-title">预测模型与模式</span>
        <button
          type="button"
          class="pp-btn pp-btn-ghost pp-btn-sm"
          :disabled="busy"
          title="重新检测 agy CLI 并刷新可用模型列表"
          @click="$emit('recheck-agy')"
        >
          刷新
        </button>
      </div>

      <div class="ms-mode-tabs" role="group" aria-label="快捷切换运行模式">
        <button
          v-for="tab in MODE_TABS"
          :key="tab.value"
          type="button"
          class="ms-mode-tab"
          :class="{ 'is-active': config.mode === tab.value }"
          :disabled="busy"
          :aria-pressed="config.mode === tab.value ? 'true' : 'false'"
          @click="handleModeSwitch(tab.value)"
        >
          {{ tab.shortLabel }}
        </button>
      </div>

      <!-- Mode 2: Subscription models via agy CLI -->
      <div v-if="config.mode === 'subscription'" class="ms-body">
        <template v-if="agyStatus.models.length > 0">
          <div v-if="agyStatus.models.length > 6" class="ms-search-wrap">
            <input
              v-model="searchQuery"
              type="search"
              class="pp-input ms-search-input"
              placeholder="筛选模型名称或 ID…"
              aria-label="筛选订阅模型"
            />
          </div>

          <div class="ms-list" role="listbox" aria-label="订阅可用模型">
            <button
              v-for="(item, idx) in filteredModels"
              :key="item.id"
              type="button"
              role="option"
              class="ms-item"
              :class="{ 'is-active': activeSubscriptionModelId === item.id }"
              :aria-selected="activeSubscriptionModelId === item.id ? 'true' : 'false'"
              :disabled="busy"
              @click="handleSelectModel(item.id)"
            >
              <span class="ms-item-check" aria-hidden="true">
                {{ activeSubscriptionModelId === item.id ? '✓' : '' }}
              </span>
              <span class="ms-item-info">
                <span class="ms-item-label">
                  {{ item.label }}
                  <span v-if="idx === 0 && !searchQuery.trim()" class="ms-item-tag">默认</span>
                </span>
                <span class="ms-item-id">{{ item.id }}</span>
              </span>
            </button>

            <div v-if="filteredModels.length === 0" class="ms-empty">
              未找到匹配“{{ searchQuery }}”的模型
            </div>
          </div>
        </template>

        <div v-else-if="isCheckingModels" class="ms-notice">
          正在检测本机 agy CLI 并获取可用模型列表…
        </div>

        <div v-else class="ms-error-box" role="alert">
          <div class="ms-error-title">未能获取到可用模型列表</div>
          <p class="ms-error-desc">
            {{ agyStatus.message || '获取模型列表时发生未知错误，请检查 agy CLI 是否已安装并登录。' }}
          </p>
          <div class="ms-error-actions">
            <button type="button" class="pp-btn pp-btn-sm" :disabled="busy" @click="$emit('recheck-agy')">
              重试获取
            </button>
            <button
              type="button"
              class="pp-btn pp-btn-sm"
              :disabled="busy"
              @click="handleModeSwitch('builtin_panel')"
            >
              切至模式 1A
            </button>
          </div>
        </div>
      </div>

      <!-- Mode 3: Custom API -->
      <div v-else-if="config.mode === 'custom_api'" class="ms-body ms-mode-summary">
        <div class="ms-summary-row">
          <span class="ms-summary-key">接口协议</span>
          <span class="ms-summary-val">{{ customProtocolLabel }}</span>
        </div>
        <div class="ms-summary-row">
          <span class="ms-summary-key">当前模型</span>
          <span class="ms-summary-val ms-mono">{{ config.customApi.model || '未设置' }}</span>
        </div>
        <div class="ms-summary-row">
          <span class="ms-summary-key">API Key</span>
          <span class="ms-summary-val">
            {{ config.customApi.hasApiKey ? config.customApi.apiKeyMasked : '未填写（本地接口可留空）' }}
          </span>
        </div>
        <button type="button" class="pp-btn pp-btn-sm ms-full-btn" @click="handleOpenSettings">
          修改自定义 API 与模型…
        </button>
      </div>

      <!-- Mode 1A / 1B: Built-in main agent -->
      <div v-else class="ms-body ms-mode-summary">
        <p class="ms-summary-desc">
          <template v-if="config.mode === 'builtin_panel'">
            当前为 <strong>模式 1A（内置侧边栏）</strong>：由当前主对话 Agent 直接生成候选提示词并推送到本面板。
          </template>
          <template v-else>
            当前为 <strong>模式 1B（原生卡片）</strong>：由当前主对话 Agent 调用 <code>ask_question</code> 弹出原生选项卡片。
          </template>
        </p>
        <p class="ms-summary-hint">
          如需指定独立后台轻量模型，可点击上方「订阅(2)」或「自定义(3)」即时切换。
        </p>
      </div>

      <div class="ms-pop-foot">
        <button type="button" class="pp-btn pp-btn-ghost pp-btn-sm ms-full-btn" @click="handleOpenSettings">
          打开完整设置…
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import type {
  AgyEnvironmentStatus,
  PredictorMode,
  PublicPluginConfig
} from '../../../src/shared/types.js';

const MODE_TABS: Array<{ value: PredictorMode; shortLabel: string }> = [
  { value: 'subscription', shortLabel: '订阅(2)' },
  { value: 'builtin_panel', shortLabel: '内置(1A)' },
  { value: 'builtin_ask_question', shortLabel: '卡片(1B)' },
  { value: 'custom_api', shortLabel: 'API(3)' }
];

const props = defineProps<{
  config: PublicPluginConfig;
  agyStatus: AgyEnvironmentStatus;
  busy: boolean;
}>();

const emit = defineEmits<{
  (e: 'select-subscription-model', modelId: string): void;
  (e: 'switch-mode', mode: PredictorMode): void;
  (e: 'recheck-agy'): void;
  (e: 'open-settings'): void;
}>();

const uid = Math.random().toString(36).slice(2, 8);
const triggerId = `pp-ms-trigger-${uid}`;
const popoverId = `pp-ms-popover-${uid}`;

const triggerRef = ref<HTMLButtonElement | null>(null);
const popoverRef = ref<HTMLDivElement | null>(null);
const isOpen = ref(false);
const searchQuery = ref('');

const supportsNativePopover =
  typeof HTMLElement !== 'undefined' && Object.hasOwn(HTMLElement.prototype, 'popover');

const isCheckingModels = computed(
  () => props.config.mode === 'subscription' && !props.agyStatus.checkedAt
);

const hasModelListError = computed(
  () =>
    props.config.mode === 'subscription' &&
    Boolean(props.agyStatus.checkedAt) &&
    (!props.agyStatus.installed ||
      !props.agyStatus.authenticated ||
      props.agyStatus.models.length === 0)
);

const activeSubscriptionModel = computed(() => {
  const models = props.agyStatus.models;
  if (models.length === 0) return undefined;
  const configured = props.config.subscription.model.trim();
  return models.find((m) => m.id === configured) ?? models[0];
});

const activeSubscriptionModelId = computed(() => activeSubscriptionModel.value?.id ?? '');

const filteredModels = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  if (!q) return props.agyStatus.models;
  return props.agyStatus.models.filter(
    (m) => m.label.toLowerCase().includes(q) || m.id.toLowerCase().includes(q)
  );
});

const customProtocolLabel = computed(() => {
  switch (props.config.customApi.protocol) {
    case 'gemini':
      return 'Google Gemini';
    case 'anthropic':
      return 'Anthropic';
    default:
      return 'OpenAI 兼容';
  }
});

const triggerLabel = computed(() => {
  switch (props.config.mode) {
    case 'subscription':
      if (activeSubscriptionModel.value) {
        return activeSubscriptionModel.value.label;
      }
      if (isCheckingModels.value) {
        return '检测模型中…';
      }
      return '未获取到模型列表';
    case 'custom_api':
      return props.config.customApi.model.trim() || '未配置 API 模型';
    case 'builtin_panel':
      return '主对话模型 · 1A';
    case 'builtin_ask_question':
      return '主对话卡片 · 1B';
  }
});

const triggerTooltip = computed(() => {
  if (props.config.mode === 'subscription') {
    if (activeSubscriptionModel.value) {
      return `当前预测模型：${activeSubscriptionModel.value.label} (${activeSubscriptionModel.value.id}) — 点击快捷切换`;
    }
    if (hasModelListError.value) {
      return `模型列表错误：${props.agyStatus.message}`;
    }
    return '正在获取订阅可用模型列表…';
  }
  if (props.config.mode === 'custom_api') {
    return `模式 3 (${customProtocolLabel.value})：${props.config.customApi.model} — 点击查看或切换`;
  }
  return `点击切换预测模式或模型`;
});

const dotStateClass = computed(() => {
  if (hasModelListError.value) return 'is-err';
  if (isCheckingModels.value) return 'is-loading';
  return 'is-ok';
});

function closePopover() {
  if (supportsNativePopover) {
    const el = popoverRef.value as (HTMLDivElement & { hidePopover?: () => void }) | null;
    try {
      if (el?.matches(':popover-open')) {
        el.hidePopover?.();
      }
    } catch {
      // Ignore if already closed
    }
  }
  isOpen.value = false;
  searchQuery.value = '';
}

function handleFallbackToggle() {
  if (supportsNativePopover) return;
  isOpen.value = !isOpen.value;
  if (!isOpen.value) {
    searchQuery.value = '';
  }
}

function onPopoverToggle(event: Event) {
  const toggleEvent = event as ToggleEvent;
  const opened = toggleEvent.newState === 'open';
  isOpen.value = opened;
  if (!opened) {
    searchQuery.value = '';
  }
}

function handleSelectModel(modelId: string) {
  emit('select-subscription-model', modelId);
  closePopover();
}

function handleModeSwitch(mode: PredictorMode) {
  if (props.config.mode === mode) return;
  emit('switch-mode', mode);
}

function handleOpenSettings() {
  closePopover();
  emit('open-settings');
}

function onDocumentClickFallback(event: MouseEvent) {
  if (supportsNativePopover || !isOpen.value) return;
  const target = event.target as Node | null;
  if (
    target &&
    !popoverRef.value?.contains(target) &&
    !triggerRef.value?.contains(target)
  ) {
    closePopover();
  }
}

onMounted(() => {
  if (!supportsNativePopover) {
    document.addEventListener('click', onDocumentClickFallback);
  }
});

onBeforeUnmount(() => {
  document.removeEventListener('click', onDocumentClickFallback);
  closePopover();
});
</script>

<style scoped>
.ms-root {
  position: relative;
  min-width: 0;
  max-width: 100%;
}

.ms-trigger {
  anchor-name: --pp-model-switcher-trigger;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 100%;
  min-width: 0;
  padding: 4px 8px;
  border-radius: 6px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--pp-text-secondary);
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  transition: background 0.14s ease, border-color 0.14s ease, color 0.14s ease;
}

.ms-trigger:hover,
.ms-trigger.is-open {
  background: var(--pp-surface-alt);
  border-color: var(--pp-border);
  color: var(--pp-text);
}

.ms-trigger.is-error {
  background: var(--pp-danger-bg);
  border-color: var(--pp-danger-border);
  color: var(--pp-danger-text);
}

.ms-trigger.is-error:hover {
  border-color: var(--pp-danger-text);
}

.ms-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex-shrink: 0;
  background: var(--pp-accent);
}

.ms-dot.is-err {
  background: var(--pp-danger-text);
}

.ms-dot.is-loading {
  background: var(--pp-text-tertiary);
  animation: pp-pulse 1.2s ease-in-out infinite;
}

.ms-trigger-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ms-chevron {
  font-size: 10px;
  flex-shrink: 0;
  opacity: 0.75;
  transition: transform 0.14s ease;
}

.ms-trigger.is-open .ms-chevron {
  transform: rotate(180deg);
}

.ms-popover {
  padding: 0;
  border: 1px solid var(--pp-border);
  border-radius: 10px;
  background: var(--pp-surface);
  color: var(--pp-text);
  box-shadow: var(--pp-shadow-popover);
  width: min(312px, calc(100vw - 20px));
  max-height: min(370px, calc(100vh - 96px));
  overflow: hidden;
}

.ms-popover:is(:popover-open, .is-fallback-open) {
  display: flex;
  flex-direction: column;
}

@supports not selector(:popover-open) {
  .ms-popover:not(.is-fallback-open) {
    display: none;
  }
}

@supports (position-area: block-start) {
  .ms-popover {
    position-anchor: --pp-model-switcher-trigger;
    inset: auto;
    margin: 0 0 6px 0;
    position-area: block-start span-inline-end;
    position-try-fallbacks: flip-inline, flip-block, flip-block flip-inline;
  }
}

@supports not (position-area: block-start) {
  .ms-popover {
    position: fixed;
    inset: auto 10px 62px 10px;
    margin: 0;
    width: auto;
  }
}

.ms-pop-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px 6px;
  border-bottom: 1px solid var(--pp-border-soft);
  flex-shrink: 0;
}

.ms-pop-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--pp-text);
}

.ms-mode-tabs {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 4px;
  padding: 7px 10px;
  border-bottom: 1px solid var(--pp-border-soft);
  background: var(--pp-bg);
  flex-shrink: 0;
}

.ms-mode-tab {
  padding: 4px 4px;
  border-radius: 6px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--pp-text-secondary);
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  transition: background 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}

.ms-mode-tab:hover:not(:disabled) {
  background: var(--pp-surface-alt);
  color: var(--pp-text);
}

.ms-mode-tab.is-active {
  background: var(--pp-accent-bg);
  border-color: var(--pp-accent-border);
  color: var(--pp-accent-text);
  font-weight: 600;
}

.ms-body {
  display: flex;
  flex-direction: column;
  min-height: 0;
  flex: 1;
  overflow: hidden;
}

.ms-search-wrap {
  padding: 7px 10px 4px;
  flex-shrink: 0;
}

.ms-search-input {
  padding: 5px 8px;
  font-size: 12px;
}

.ms-list {
  overflow-y: auto;
  padding: 4px 6px 6px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.ms-item {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  width: 100%;
  padding: 6px 8px;
  border: 1px solid transparent;
  border-radius: 7px;
  background: transparent;
  color: var(--pp-text);
  text-align: left;
  cursor: pointer;
  transition: background 0.12s ease, border-color 0.12s ease;
}

.ms-item:hover:not(:disabled) {
  background: var(--pp-surface-alt);
}

.ms-item.is-active {
  background: var(--pp-accent-bg);
  border-color: var(--pp-accent-border);
}

.ms-item-check {
  width: 14px;
  flex-shrink: 0;
  font-size: 12px;
  font-weight: 700;
  color: var(--pp-accent-text);
  line-height: 1.4;
}

.ms-item-info {
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: 1px;
}

.ms-item-label {
  font-size: 12px;
  font-weight: 500;
  color: var(--pp-text);
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
}

.ms-item-tag {
  padding: 0 5px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 500;
  background: var(--pp-surface-alt);
  border: 1px solid var(--pp-border);
  color: var(--pp-text-secondary);
}

.ms-item-id {
  font-family: var(--pp-font-mono);
  font-size: 10.5px;
  color: var(--pp-text-tertiary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ms-empty,
.ms-notice {
  padding: 14px 12px;
  text-align: center;
  font-size: 12px;
  color: var(--pp-text-secondary);
}

.ms-error-box {
  margin: 8px 10px;
  padding: 9px 10px;
  border-radius: 8px;
  border: 1px solid var(--pp-danger-border);
  background: var(--pp-danger-bg);
  color: var(--pp-danger-text);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.ms-error-title {
  font-size: 12px;
  font-weight: 600;
}

.ms-error-desc {
  margin: 0;
  font-size: 11.5px;
  line-height: 1.45;
  color: var(--pp-text);
}

.ms-error-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.ms-mode-summary {
  padding: 10px 12px;
  gap: 7px;
}

.ms-summary-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
}

.ms-summary-key {
  color: var(--pp-text-secondary);
  flex-shrink: 0;
}

.ms-summary-val {
  color: var(--pp-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ms-mono {
  font-family: var(--pp-font-mono);
  font-size: 11.5px;
}

.ms-summary-desc,
.ms-summary-hint {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--pp-text);
}

.ms-summary-hint {
  font-size: 11.5px;
  color: var(--pp-text-secondary);
}

.ms-summary-desc code {
  padding: 1px 4px;
  border-radius: 4px;
  background: var(--pp-surface-alt);
  font-family: var(--pp-font-mono);
  font-size: 11px;
}

.ms-pop-foot {
  padding: 6px 8px;
  border-top: 1px solid var(--pp-border-soft);
  background: var(--pp-bg);
  flex-shrink: 0;
}

.ms-full-btn {
  width: 100%;
}
</style>
