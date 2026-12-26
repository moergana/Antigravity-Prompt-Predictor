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
      <span class="ms-chevron" aria-hidden="true">
        <AppIcon name="chevron-down" :size="11" :stroke-width="1.8" />
      </span>
    </button>

    <div
      :id="popoverId"
      ref="popoverRef"
      popover="auto"
      role="dialog"
      aria-label="快捷切换预测模型"
      class="pp-ms-popover"
      :class="{ 'is-fallback-open': !supportsNativePopover && isOpen }"
      @toggle="onPopoverToggle"
    >
      <div class="ms-pop-head">
        <span class="ms-pop-title">预测模型与模式</span>
        <button
          type="button"
          class="pp-icon-btn ms-refresh-btn"
          :disabled="busy"
          title="重新检测 agy CLI 并刷新可用模型列表"
          @click="$emit('recheck-agy')"
        >
          <span :class="{ 'pp-spinning': busy }">
            <AppIcon name="refresh" :size="12" />
          </span>
          <span>刷新</span>
        </button>
      </div>

      <div class="ms-mode-wrap">
        <SegmentedControl
          :model-value="config.mode"
          :options="MODE_TABS"
          size="sm"
          :disabled="busy"
          aria-label="快捷切换运行模式"
          @update:model-value="handleModeSwitch"
        />
      </div>

      <Transition name="pp-fade-slide" mode="out-in">
        <!-- Mode: Subscription models via agy CLI -->
        <div v-if="config.mode === 'subscription'" key="subscription" class="ms-body">
          <template v-if="agyStatus.models.length > 0">
            <div v-if="agyStatus.models.length > 6" class="ms-search-outer">
              <div class="ms-search-wrap">
                <AppIcon name="search" :size="12" class="ms-search-icon" />
                <input
                  v-model="searchQuery"
                  type="search"
                  class="ms-search-input"
                  placeholder="筛选模型名称或 ID…"
                  aria-label="筛选订阅模型"
                />
                <button
                  v-if="searchQuery"
                  type="button"
                  class="ms-search-clear"
                  aria-label="清空搜索"
                  @click="searchQuery = ''"
                >
                  <AppIcon name="x" :size="11" />
                </button>
              </div>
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
                  <AppIcon
                    v-if="activeSubscriptionModelId === item.id"
                    name="check"
                    :size="12"
                    :stroke-width="2"
                    class="ms-check-icon"
                  />
                </span>
                <span class="ms-item-info">
                  <span class="ms-item-label">
                    <span class="ms-item-name">{{ item.label }}</span>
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
            <span class="pp-spinning" aria-hidden="true">
              <AppIcon name="refresh" :size="13" />
            </span>
            <span>正在检测本机 agy CLI 并获取可用模型列表…</span>
          </div>

          <div v-else class="ms-error-box" role="alert">
            <div class="ms-error-title">
              <AppIcon name="alert" :size="13" />
              <span>未能获取到可用模型列表</span>
            </div>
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
                切至主对话生成
              </button>
            </div>
          </div>
        </div>

        <!-- Mode: Custom API -->
        <div v-else-if="config.mode === 'custom_api'" key="custom_api" class="ms-body ms-mode-summary">
          <div class="ms-summary-card">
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
          </div>
          <button type="button" class="pp-btn pp-btn-accent pp-btn-sm ms-full-btn" @click="handleOpenSettings">
            修改自定义 API 与模型…
          </button>
        </div>

        <!-- Built-in main agent modes -->
        <div v-else :key="config.mode" class="ms-body ms-mode-summary">
          <p class="ms-summary-desc">
            <template v-if="config.mode === 'builtin_panel'">
              当前为 <strong>主对话生成 → 侧边栏草稿箱</strong>：由当前主对话 Agent 直接生成候选提示词并推送到本面板。
            </template>
            <template v-else>
              当前为 <strong>主对话生成 → 原生选择卡片</strong>：由当前主对话 Agent 调用 <code>ask_question</code> 弹出原生选项卡片。
            </template>
          </p>
          <p class="ms-summary-hint">
            如需指定独立后台轻量模型，可点击上方「订阅模型」或「自定义 API」即时切换。
          </p>
        </div>
      </Transition>

      <div class="ms-pop-foot">
        <button type="button" class="pp-btn pp-btn-ghost pp-btn-sm ms-full-btn" @click="handleOpenSettings">
          <AppIcon name="sliders" :size="12" />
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
import AppIcon from './AppIcon.vue';
import SegmentedControl, { type SegmentedOption } from './SegmentedControl.vue';

const MODE_TABS: Array<SegmentedOption<PredictorMode>> = [
  { value: 'subscription', label: '订阅模型' },
  { value: 'builtin_panel', label: '侧边栏' },
  { value: 'builtin_ask_question', label: '原生卡片' },
  { value: 'custom_api', label: 'API' }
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

let cachedDisplayTransitionSupport: boolean | undefined;

function canTransitionDisplay(): boolean {
  if (cachedDisplayTransitionSupport !== undefined) return cachedDisplayTransitionSupport;
  if (
    typeof window === 'undefined' ||
    !window.CSS?.supports?.('transition-behavior', 'allow-discrete') ||
    !document.body
  ) {
    return false;
  }
  const probe = document.createElement('div');
  probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;';
  document.body.appendChild(probe);
  getComputedStyle(probe).display;
  probe.style.display = 'none';
  cachedDisplayTransitionSupport = getComputedStyle(probe).display === 'block';
  probe.remove();
  return cachedDisplayTransitionSupport;
}

function supportsTopLayerExit(): boolean {
  return Boolean(
    typeof window !== 'undefined' &&
      window.CSS?.supports?.('overlay', 'auto') &&
      canTransitionDisplay()
  );
}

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
      return '主对话 → 侧边栏';
    case 'builtin_ask_question':
      return '原生选择卡片';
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
    return `自定义 API (${customProtocolLabel.value})：${props.config.customApi.model} — 点击查看或切换`;
  }
  return '点击切换预测模式或模型';
});

const dotStateClass = computed(() => {
  if (hasModelListError.value) return 'is-err';
  if (isCheckingModels.value) return 'is-loading';
  return 'is-ok';
});

async function closePopover() {
  const el = popoverRef.value as (HTMLDivElement & { hidePopover?: () => void }) | null;
  if (supportsNativePopover && el) {
    try {
      if (el.matches(':popover-open')) {
        if (!supportsTopLayerExit()) {
          el.setAttribute('data-closing', '');
          const animations = el.getAnimations?.({ subtree: false }) ?? [];
          if (animations.length > 0) {
            await Promise.race([
              Promise.allSettled(animations.map((a) => a.finished)),
              new Promise((resolve) => window.setTimeout(resolve, 260))
            ]);
          }
          if (!el.hasAttribute('data-closing')) return;
          el.removeAttribute('data-closing');
        }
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
  if (opened) {
    popoverRef.value?.removeAttribute('data-closing');
  }
  isOpen.value = opened;
  if (!opened) {
    searchQuery.value = '';
  }
}

function handleSelectModel(modelId: string) {
  emit('select-subscription-model', modelId);
  void closePopover();
}

function handleModeSwitch(mode: PredictorMode) {
  if (props.config.mode === mode) return;
  emit('switch-mode', mode);
}

function handleOpenSettings() {
  void closePopover();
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
    void closePopover();
  }
}

onMounted(() => {
  if (!supportsNativePopover) {
    document.addEventListener('click', onDocumentClickFallback);
  }
});

onBeforeUnmount(() => {
  document.removeEventListener('click', onDocumentClickFallback);
  const el = popoverRef.value as (HTMLDivElement & { hidePopover?: () => void }) | null;
  if (supportsNativePopover && el?.matches?.(':popover-open')) {
    try {
      el.hidePopover?.();
    } catch {
      // Ignore
    }
  }
});
</script>

<!-- Keep top-layer @starting-style transitions top-level/unscoped for reliable cascade -->
<style>
.pp-ms-popover {
  padding: 0;
  border: 1px solid var(--pp-hairline-strong);
  border-radius: var(--pp-radius-lg);
  background: var(--pp-card);
  color: var(--pp-text);
  box-shadow: var(--pp-shadow-popover);
  width: min(318px, calc(100vw - 20px));
  max-height: min(382px, calc(100vh - 96px));
  overflow: hidden;
  transform-origin: bottom left;
  opacity: 0;
  transition-property: opacity, transform, display, overlay;
  transition-duration: 195ms;
  transition-timing-function: var(--pp-ease-modern);
  transition-behavior: allow-discrete;
}

@media (prefers-reduced-motion: no-preference) {
  .pp-ms-popover {
    transform: translate3d(0, 6px, 0) scale(0.97);
  }
}

.pp-ms-popover:is(:popover-open, .is-fallback-open):where(:not([data-closing])) {
  display: flex;
  flex-direction: column;
  opacity: 1;
}

@media (prefers-reduced-motion: no-preference) {
  .pp-ms-popover:is(:popover-open, .is-fallback-open):where(:not([data-closing])) {
    transform: translate3d(0, 0, 0) scale(1);
  }
}

@starting-style {
  .pp-ms-popover:is(:popover-open, .is-fallback-open):where(:not([data-closing])) {
    opacity: 0;
  }

  @media (prefers-reduced-motion: no-preference) {
    .pp-ms-popover:is(:popover-open, .is-fallback-open):where(:not([data-closing])) {
      transform: translate3d(0, 6px, 0) scale(0.97);
    }
  }
}

@media (prefers-reduced-motion: reduce) {
  .pp-ms-popover {
    transition-duration: 100ms;
  }
}

@supports not selector(:popover-open) {
  .pp-ms-popover:not(.is-fallback-open) {
    display: none;
  }
}

@supports (position-area: block-start) {
  .pp-ms-popover {
    position-anchor: --pp-model-switcher-trigger;
    inset: auto;
    margin: 0 0 7px 0;
    position-area: block-start span-inline-end;
    position-try-fallbacks: flip-inline, flip-block, flip-block flip-inline;
  }
}

@supports not (position-area: block-start) {
  .pp-ms-popover {
    position: fixed;
    inset: auto 10px 64px 10px;
    margin: 0;
    width: auto;
  }
}
</style>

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
  gap: 6px;
  max-width: 100%;
  min-width: 0;
  height: 25px;
  padding: 0 8px;
  border-radius: var(--pp-radius-sm);
  border: 1px solid transparent;
  background: var(--pp-fill-subtle);
  color: var(--pp-text-secondary);
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  transition:
    background-color var(--pp-dur-fast) var(--pp-ease-modern),
    border-color var(--pp-dur-fast) var(--pp-ease-modern),
    color var(--pp-dur-fast) var(--pp-ease-modern),
    transform 130ms var(--pp-ease-modern);
}

.ms-trigger:hover,
.ms-trigger.is-open {
  background: var(--pp-fill-hover);
  color: var(--pp-text);
}

.ms-trigger:active {
  transform: scale(0.97);
}

.ms-trigger.is-error {
  background: var(--pp-danger-bg);
  border-color: color-mix(in srgb, var(--pp-danger-border) 70%, transparent);
  color: var(--pp-danger-text);
}

.ms-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex-shrink: 0;
  background: var(--pp-accent);
  transition: background-color var(--pp-dur-fast) var(--pp-ease-modern);
}

.ms-dot.is-err {
  background: var(--pp-danger-text);
}

.ms-dot.is-loading {
  background: var(--pp-text-tertiary);
}

@media (prefers-reduced-motion: no-preference) {
  .ms-dot.is-loading {
    animation: pp-pulse-dot 1.15s ease-in-out infinite;
  }
}

.ms-trigger-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ms-chevron {
  display: inline-flex;
  flex-shrink: 0;
  opacity: 0.72;
  transition: transform 200ms var(--pp-ease-modern);
}

.ms-trigger.is-open .ms-chevron {
  transform: rotate(180deg);
}

.ms-pop-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 9px 10px 7px 11px;
  border-bottom: 1px solid var(--pp-hairline);
  flex-shrink: 0;
}

.ms-pop-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--pp-text);
}

.ms-refresh-btn {
  height: 23px;
  padding: 0 7px;
  font-size: 11px;
}

.ms-mode-wrap {
  padding: 7px 10px;
  border-bottom: 1px solid var(--pp-hairline);
  flex-shrink: 0;
}

.ms-body {
  display: flex;
  flex-direction: column;
  min-height: 0;
  flex: 1;
  overflow: hidden;
}

.ms-search-outer {
  padding: 7px 10px 3px;
  flex-shrink: 0;
}

.ms-search-wrap {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 8px;
  border-radius: var(--pp-radius-sm);
  background: var(--pp-fill-subtle);
  transition:
    background-color var(--pp-dur-fast) var(--pp-ease-modern),
    box-shadow var(--pp-dur-fast) var(--pp-ease-modern);
}

.ms-search-wrap:focus-within {
  background: var(--pp-fill-hover);
  box-shadow: var(--pp-focus-ring);
}

.ms-search-icon {
  color: var(--pp-text-tertiary);
}

.ms-search-input {
  flex: 1;
  min-width: 0;
  border: none;
  background: transparent;
  color: var(--pp-text);
  font-size: 12px;
  outline: none;
  padding: 0;
}

.ms-search-input:focus-visible {
  box-shadow: none;
}

.ms-search-clear {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 17px;
  height: 17px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--pp-text-tertiary);
  cursor: pointer;
  transition:
    background-color var(--pp-dur-instant) var(--pp-ease-fast),
    color var(--pp-dur-instant) var(--pp-ease-fast);
}

.ms-search-clear:hover {
  background: var(--pp-fill-hover);
  color: var(--pp-text);
}

.ms-list {
  overflow-y: auto;
  padding: 5px 6px 6px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.ms-item {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  width: 100%;
  padding: 6px 8px;
  border: 1px solid transparent;
  border-radius: var(--pp-radius-sm);
  background: transparent;
  color: var(--pp-text);
  text-align: left;
  cursor: pointer;
  transition:
    background-color var(--pp-dur-fast) var(--pp-ease-modern),
    border-color var(--pp-dur-fast) var(--pp-ease-modern),
    transform 120ms var(--pp-ease-modern);
}

.ms-item:hover:not(:disabled) {
  background: var(--pp-fill-subtle);
}

.ms-item:active:not(:disabled) {
  transform: scale(0.985);
}

.ms-item.is-active {
  background: var(--pp-accent-soft);
  border-color: color-mix(in srgb, var(--pp-accent) 26%, transparent);
}

.ms-item-check {
  width: 14px;
  height: 17px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  color: var(--pp-accent-text);
}

@media (prefers-reduced-motion: no-preference) {
  .ms-check-icon {
    animation: pp-pop-in 220ms var(--pp-ease-modern);
  }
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

.ms-item.is-active .ms-item-name {
  font-weight: 600;
  color: var(--pp-accent-text);
}

.ms-item-tag {
  padding: 0 5px;
  border-radius: var(--pp-radius-pill);
  font-size: 10px;
  font-weight: 600;
  background: var(--pp-fill-hover);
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
  padding: 16px 12px;
  text-align: center;
  font-size: 12px;
  color: var(--pp-text-secondary);
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
}

.ms-error-box {
  margin: 8px 10px;
  padding: 9px 10px;
  border-radius: var(--pp-radius-sm);
  border: 1px solid color-mix(in srgb, var(--pp-danger-border) 70%, transparent);
  background: var(--pp-danger-bg);
  color: var(--pp-danger-text);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.ms-error-title {
  display: flex;
  align-items: center;
  gap: 5px;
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
  padding: 10px 11px;
  gap: 8px;
}

.ms-summary-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 10px;
  border-radius: var(--pp-radius-sm);
  background: var(--pp-fill-subtle);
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
  font-weight: 500;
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
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--pp-fill-hover);
  font-family: var(--pp-font-mono);
  font-size: 11px;
}

.ms-pop-foot {
  padding: 6px 8px;
  border-top: 1px solid var(--pp-hairline);
  flex-shrink: 0;
}

.ms-full-btn {
  width: 100%;
}

@media (prefers-reduced-motion: reduce) {
  .ms-trigger:active,
  .ms-item:active:not(:disabled) {
    transform: none;
  }
}
</style>
