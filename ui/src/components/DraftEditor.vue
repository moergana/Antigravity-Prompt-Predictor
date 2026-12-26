<template>
  <section class="draft-box" :class="{ 'is-compact': compact }">
    <div class="draft-header">
      <div class="draft-title-group">
        <span class="draft-title">草稿审查与编辑区</span>
        <span v-if="modelValue.length > 0" class="draft-count">{{ modelValue.length }} 字</span>
      </div>

      <div class="draft-secondary-actions">
        <button class="pp-btn pp-btn-ghost pp-btn-sm" :disabled="!hasText" @click="copyDraft">
          {{ copied ? '已复制 ✓' : '复制' }}
        </button>
        <button
          v-if="canAttachContext"
          class="pp-btn pp-btn-ghost pp-btn-sm"
          :disabled="!hasText"
          title="作为上下文胶囊挂载到原生输入框上方"
          @click="$emit('attach', modelValue)"
        >
          附为上下文
        </button>
        <button
          class="pp-btn pp-btn-ghost pp-btn-sm"
          :disabled="!hasText"
          @click="$emit('update:modelValue', '')"
        >
          清空
        </button>
      </div>
    </div>

    <div class="draft-composer">
      <textarea
        ref="textareaRef"
        class="draft-textarea"
        :value="modelValue"
        :rows="compact ? 2 : 4"
        :placeholder="placeholderText"
        @input="onInput"
        @keydown="onKeydown"
      ></textarea>

      <div class="draft-composer-bar">
        <div class="draft-model-slot">
          <ModelSwitcher
            :config="config"
            :agy-status="agyStatus"
            :busy="busy"
            @select-subscription-model="$emit('select-subscription-model', $event)"
            @switch-mode="$emit('switch-mode', $event)"
            @recheck-agy="$emit('recheck-agy')"
            @open-settings="$emit('open-settings')"
          />
        </div>

        <div class="draft-send-group">
          <button
            type="button"
            class="draft-shortcut-btn"
            :disabled="busy"
            :title="shortcutToggleTooltip"
            @click="$emit('toggle-send-shortcut')"
          >
            {{ effectiveSendShortcut === 'enter' ? 'Enter' : 'Ctrl+↵' }}
          </button>
          <button
            class="pp-btn pp-btn-primary pp-btn-sm draft-send-btn"
            :disabled="!hasText || sending || !canSendMessage"
            :title="sendButtonTooltip"
            @click="$emit('send', modelValue)"
          >
            {{ sending ? '发送中…' : '确认发送 ↵' }}
          </button>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import type {
  AgyEnvironmentStatus,
  PredictorMode,
  PublicPluginConfig,
  SendShortcut
} from '../../../src/shared/types.js';
import ModelSwitcher from './ModelSwitcher.vue';

const props = defineProps<{
  modelValue: string;
  sending: boolean;
  busy: boolean;
  compact?: boolean;
  sendShortcut: SendShortcut;
  canSendMessage: boolean;
  canAttachContext: boolean;
  config: PublicPluginConfig;
  agyStatus: AgyEnvironmentStatus;
}>();

const emit = defineEmits<{
  (e: 'update:modelValue', value: string): void;
  (e: 'send', value: string): void;
  (e: 'attach', value: string): void;
  (e: 'copied'): void;
  (e: 'toggle-send-shortcut'): void;
  (e: 'select-subscription-model', modelId: string): void;
  (e: 'switch-mode', mode: PredictorMode): void;
  (e: 'recheck-agy'): void;
  (e: 'open-settings'): void;
}>();

const textareaRef = ref<HTMLTextAreaElement | null>(null);
const copied = ref(false);
const hasText = computed(() => props.modelValue.trim().length > 0);
const effectiveSendShortcut = computed<SendShortcut>(() =>
  props.sendShortcut === 'enter' ? 'enter' : 'ctrl_enter'
);

const placeholderText = computed(() =>
  effectiveSendShortcut.value === 'enter'
    ? '点击上方预测卡片填充至此，审查修改后按 Enter 发送（Shift+Enter 换行）…'
    : '点击上方预测卡片填充至此，审查修改后按 Ctrl+Enter 发送（Enter 换行）…'
);

const sendButtonTooltip = computed(() => {
  if (!props.canSendMessage) {
    return '当前视图不支持直接发送，请使用复制';
  }
  return effectiveSendShortcut.value === 'enter'
    ? '快捷键 Enter 发送（Shift+Enter 换行）'
    : '快捷键 Ctrl+Enter 发送（Enter 换行）';
});

const shortcutToggleTooltip = computed(() =>
  effectiveSendShortcut.value === 'enter'
    ? '当前：Enter 发送（Shift+Enter 换行）— 点击切换为 Ctrl+Enter 发送'
    : '当前：Ctrl+Enter 发送（Enter 换行）— 点击切换为 Enter 发送'
);

function onInput(event: Event) {
  emit('update:modelValue', (event.target as HTMLTextAreaElement).value);
}

function onKeydown(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) return;
  if (event.key !== 'Enter') return;

  if (effectiveSendShortcut.value === 'enter') {
    if (!event.shiftKey && !event.altKey && hasText.value) {
      event.preventDefault();
      emit('send', props.modelValue);
    }
    return;
  }

  if ((event.ctrlKey || event.metaKey) && hasText.value) {
    event.preventDefault();
    emit('send', props.modelValue);
  }
}

async function copyDraft() {
  const text = props.modelValue.trim();
  if (!text) return;

  let ok = false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      ok = true;
    }
  } catch {
    ok = false;
  }

  // Fallback for sandboxed iframes where navigator.clipboard may be restricted
  if (!ok && textareaRef.value) {
    try {
      textareaRef.value.select();
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
  }

  if (ok) {
    copied.value = true;
    emit('copied');
    window.setTimeout(() => {
      copied.value = false;
    }, 1800);
  }
}

function focusEditor() {
  const el = textareaRef.value;
  if (!el) return;
  el.focus();
  const len = el.value.length;
  el.setSelectionRange(len, len);
}

defineExpose({ focusEditor });
</script>

<style scoped>
.draft-box {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 9px 12px 12px;
  border-top: 1px solid var(--pp-border);
  background: var(--pp-surface);
  flex-shrink: 0;
}

.draft-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  flex-wrap: wrap;
}

.draft-title-group {
  display: flex;
  align-items: center;
  gap: 6px;
}

.draft-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--pp-text);
}

.draft-count {
  font-size: 11px;
  color: var(--pp-text-tertiary);
}

.draft-secondary-actions {
  display: flex;
  align-items: center;
  gap: 2px;
}

.draft-composer {
  display: flex;
  flex-direction: column;
  border: 1px solid var(--pp-border);
  border-radius: 10px;
  background: var(--pp-bg);
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}

.draft-composer:focus-within {
  border-color: var(--pp-accent);
  box-shadow: 0 0 0 2px var(--pp-accent-bg);
}

.draft-textarea {
  width: 100%;
  padding: 8px 10px 6px;
  border: none;
  background: transparent;
  color: var(--pp-text);
  outline: none;
  resize: vertical;
  min-height: 70px;
  max-height: 220px;
  line-height: 1.48;
}

.draft-composer-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 5px 7px 6px;
  border-top: 1px solid var(--pp-border-soft);
}

.draft-model-slot {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
}

.draft-send-group {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
}

.draft-shortcut-btn {
  padding: 3px 6px;
  border-radius: 5px;
  border: 1px solid var(--pp-border);
  background: var(--pp-surface);
  color: var(--pp-text-secondary);
  font-family: var(--pp-font-mono);
  font-size: 10.5px;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.14s ease, border-color 0.14s ease, color 0.14s ease;
}

.draft-shortcut-btn:hover:not(:disabled) {
  background: var(--pp-surface-alt);
  border-color: var(--pp-accent);
  color: var(--pp-text);
}

.draft-shortcut-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.draft-send-btn {
  flex-shrink: 0;
  padding: 5px 11px;
}

.draft-box.is-compact {
  padding: 6px 10px 8px;
  gap: 5px;
}

.draft-box.is-compact .draft-textarea {
  min-height: 46px;
  padding: 6px 8px 4px;
}

.draft-box.is-compact .draft-composer-bar {
  padding: 4px 6px;
}
</style>
