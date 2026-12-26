<template>
  <section class="sugg-section" :class="{ 'is-compact': compact }">
    <div class="sugg-section-head">
      <span class="sugg-title">预测候选提示词</span>
      <span v-if="metaText" class="sugg-meta">{{ metaText }}</span>
    </div>

    <div v-if="prediction.status === 'error' && prediction.error" class="sugg-error">
      <div class="sugg-error-text">{{ prediction.error }}</div>
      <div class="sugg-error-actions">
        <button class="pp-btn pp-btn-sm" @click="$emit('open-settings')">检查设置</button>
        <button
          v-if="canManualTrigger"
          class="pp-btn pp-btn-sm"
          :disabled="busy"
          @click="$emit('retry')"
        >
          重试
        </button>
      </div>
    </div>

    <div v-if="prediction.status === 'generating'" class="sugg-loading">
      <div class="sugg-loading-label">正在结合最近对话预测下一句提示词…</div>
      <div v-for="n in 3" :key="n" class="sugg-skeleton-card">
        <div class="pp-skeleton" style="height: 12px; width: 32%; margin-bottom: 8px"></div>
        <div class="pp-skeleton" style="height: 13px; width: 92%; margin-bottom: 5px"></div>
        <div class="pp-skeleton" style="height: 13px; width: 70%"></div>
      </div>
    </div>

    <div v-else-if="prediction.suggestions.length > 0" class="sugg-list">
      <article
        v-for="(item, idx) in prediction.suggestions"
        :key="item.id"
        class="sugg-card"
        :class="{ 'is-selected': selectedId === item.id }"
        :title="compact ? item.prompt : undefined"
        tabindex="0"
        role="button"
        @click="$emit('select', item)"
        @keydown.enter.prevent="$emit('select', item)"
        @keydown.space.prevent="$emit('select', item)"
      >
        <div class="sugg-card-top">
          <div class="sugg-card-left">
            <span class="sugg-index">{{ idx + 1 }}</span>
            <span class="sugg-label">{{ item.label }}</span>
          </div>
          <div class="sugg-card-actions" @click.stop>
            <button
              class="pp-btn pp-btn-ghost pp-btn-sm"
              title="追加到当前草稿框末尾"
              @click="$emit('append', item)"
            >
              {{ compact ? '+' : '+ 追加' }}
            </button>
          </div>
        </div>
        <p class="sugg-prompt">{{ item.prompt }}</p>
        <p v-if="item.rationale && !compact" class="sugg-rationale">{{ item.rationale }}</p>
      </article>
      <div v-if="!compact" class="sugg-tip">
        点击任意卡片（或按数字键 <kbd>1</kbd>-<kbd>{{ prediction.suggestions.length }}</kbd>）将内容<strong>填入下方草稿框</strong>，不会直接发送。
      </div>
    </div>

    <div v-else class="sugg-empty">
      <p class="sugg-empty-title">等待对话上下文</p>
      <p class="sugg-empty-desc">
        <template v-if="mode === 'builtin_ask_question'">
          当前为 <strong>主对话生成 → 原生选择卡片</strong>：每轮回复结束时会在主对话弹出原生交互选择卡片。如需在侧边栏编辑草稿后再发送，可切换至「订阅账号模型」「侧边栏草稿推送」或「自定义外部 API」。
        </template>
        <template v-else-if="mode === 'builtin_panel'">
          当前为 <strong>主对话生成 → 侧边栏草稿箱</strong>：主对话完成一轮回复后，候选建议会自动推送到这里供你审查修改。
        </template>
        <template v-else>
          在主对话完成一轮问答后，这里会自动预测下一句提示词。
          <span v-if="hasTranscriptContext">也可以点击右上角「立即预测」手动生成。</span>
        </template>
      </p>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type {
  PredictionState,
  PredictorMode,
  PromptSuggestion
} from '../../../src/shared/types.js';

const props = defineProps<{
  prediction: PredictionState;
  selectedId: string;
  mode: PredictorMode;
  hasTranscriptContext: boolean;
  busy: boolean;
  compact?: boolean;
}>();

defineEmits<{
  (e: 'select', item: PromptSuggestion): void;
  (e: 'append', item: PromptSuggestion): void;
  (e: 'retry'): void;
  (e: 'open-settings'): void;
}>();

const canManualTrigger = computed(
  () => props.mode === 'subscription' || props.mode === 'custom_api'
);

const metaText = computed(() => {
  const parts: string[] = [];
  if (props.prediction.sourceModel) {
    parts.push(props.prediction.sourceModel);
  }
  if (typeof props.prediction.latencyMs === 'number' && props.prediction.latencyMs > 0) {
    parts.push(`${(props.prediction.latencyMs / 1000).toFixed(1)}s`);
  }
  return parts.join(' · ');
});
</script>

<style scoped>
.sugg-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.sugg-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.sugg-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--pp-text-secondary);
  text-transform: uppercase;
  letter-spacing: 0.03em;
}

.sugg-meta {
  font-size: 11px;
  color: var(--pp-text-tertiary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sugg-error {
  padding: 9px 11px;
  border-radius: 8px;
  border: 1px solid var(--pp-danger-border);
  background: var(--pp-danger-bg);
  color: var(--pp-danger-text);
  display: flex;
  flex-direction: column;
  gap: 7px;
  font-size: 12px;
}

.sugg-error-actions {
  display: flex;
  gap: 6px;
}

.sugg-loading {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.sugg-loading-label {
  font-size: 12px;
  color: var(--pp-text-secondary);
}

.sugg-skeleton-card {
  padding: 11px;
  border-radius: 9px;
  border: 1px solid var(--pp-border-soft);
  background: var(--pp-surface);
}

.sugg-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.sugg-card {
  padding: 10px 12px;
  border-radius: 9px;
  border: 1px solid var(--pp-border);
  background: var(--pp-surface);
  cursor: pointer;
  transition: border-color 0.15s ease, background 0.15s ease, box-shadow 0.15s ease;
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.sugg-card:hover {
  border-color: var(--pp-accent);
  background: var(--pp-surface-alt);
}

.sugg-card.is-selected {
  border-color: var(--pp-accent);
  background: var(--pp-accent-bg);
  box-shadow: 0 0 0 1px var(--pp-accent);
}

.sugg-card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.sugg-card-left {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.sugg-index {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  border-radius: 5px;
  background: var(--pp-surface-alt);
  border: 1px solid var(--pp-border);
  font-size: 11px;
  font-weight: 600;
  color: var(--pp-text-secondary);
  flex-shrink: 0;
}

.sugg-card.is-selected .sugg-index {
  background: var(--pp-inverse-bg);
  border-color: var(--pp-inverse-bg);
  color: var(--pp-inverse-text);
}

.sugg-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--pp-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sugg-prompt {
  margin: 0;
  font-size: 12.8px;
  color: var(--pp-text);
  white-space: pre-wrap;
  word-break: break-word;
}

.sugg-rationale {
  margin: 0;
  font-size: 11.5px;
  color: var(--pp-text-secondary);
}

.sugg-tip {
  font-size: 11.5px;
  color: var(--pp-text-tertiary);
  padding: 2px 2px 0;
}

.sugg-tip kbd {
  padding: 1px 4px;
  border-radius: 4px;
  border: 1px solid var(--pp-border);
  background: var(--pp-surface);
  font-size: 10.5px;
}

.sugg-empty {
  padding: 18px 14px;
  border-radius: 9px;
  border: 1px dashed var(--pp-border);
  background: var(--pp-surface);
  text-align: center;
}

.sugg-empty-title {
  margin: 0 0 6px;
  font-weight: 600;
  font-size: 13px;
}

.sugg-empty-desc {
  margin: 0;
  font-size: 12px;
  color: var(--pp-text-secondary);
}

.sugg-section.is-compact .sugg-list {
  gap: 5px;
}

.sugg-section.is-compact .sugg-card {
  padding: 6px 9px;
  gap: 3px;
}

.sugg-section.is-compact .sugg-prompt {
  font-size: 12px;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
</style>
