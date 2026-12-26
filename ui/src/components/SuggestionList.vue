<template>
  <section class="sugg-section" :class="{ 'is-compact': compact }">
    <div class="sugg-section-head">
      <div class="sugg-title-wrap">
        <span class="sugg-title">候选提示词</span>
        <span v-if="prediction.suggestions.length > 0 && prediction.status !== 'generating'" class="sugg-count-pill">
          {{ prediction.suggestions.length }}
        </span>
      </div>
      <Transition name="pp-fade-slide">
        <span v-if="metaText" :key="metaText" class="sugg-meta">{{ metaText }}</span>
      </Transition>
    </div>

    <Transition name="pp-collapse">
      <div v-if="prediction.status === 'error' && prediction.error" class="sugg-error" role="alert">
        <div class="sugg-error-head">
          <span class="sugg-error-icon" aria-hidden="true">
            <AppIcon name="alert" :size="13" />
          </span>
          <div class="sugg-error-text">{{ prediction.error }}</div>
        </div>
        <div class="sugg-error-actions">
          <button type="button" class="pp-btn pp-btn-sm" @click="$emit('open-settings')">
            检查设置
          </button>
          <button
            v-if="canManualTrigger"
            type="button"
            class="pp-btn pp-btn-sm"
            :disabled="busy"
            @click="$emit('retry')"
          >
            <AppIcon name="refresh" :size="12" />
            重试
          </button>
        </div>
      </div>
    </Transition>

    <Transition name="pp-fade-slide" mode="out-in">
      <!-- Generating state: progress hairline + shimmer skeleton cards -->
      <div v-if="prediction.status === 'generating'" key="loading" class="sugg-loading">
        <div class="sugg-loading-head">
          <span class="sugg-loading-sparkle" aria-hidden="true">
            <AppIcon name="sparkles" :size="13" />
          </span>
          <span class="sugg-loading-label">正在结合最近对话预测下一句提示词…</span>
        </div>
        <div class="sugg-progress-track" aria-hidden="true">
          <span class="sugg-progress-bar"></span>
        </div>
        <div
          v-for="(widths, idx) in SKELETON_ROWS"
          :key="idx"
          class="sugg-skeleton-card"
          :style="fallbackSiblingStyle(idx)"
        >
          <div class="sugg-skeleton-top">
            <div class="pp-skeleton sugg-sk-badge"></div>
            <div class="pp-skeleton sugg-sk-label" :style="{ width: widths[0] }"></div>
          </div>
          <div class="pp-skeleton sugg-sk-line" :style="{ width: widths[1] }"></div>
          <div v-if="!compact" class="pp-skeleton sugg-sk-line" :style="{ width: widths[2] }"></div>
        </div>
      </div>

      <!-- Ready state: staggered suggestion cards -->
      <div
        v-else-if="prediction.suggestions.length > 0"
        :key="batchKey"
        class="sugg-list"
      >
        <article
          v-for="(item, idx) in prediction.suggestions"
          :key="item.id"
          class="sugg-card"
          :class="{ 'is-selected': selectedId === item.id }"
          :style="fallbackSiblingStyle(idx)"
          :title="compact ? item.prompt : undefined"
          tabindex="0"
          role="button"
          @click="$emit('select', item)"
          @keydown.enter.prevent="$emit('select', item)"
          @keydown.space.prevent="$emit('select', item)"
        >
          <div class="sugg-card-top">
            <div class="sugg-card-left">
              <span class="sugg-index" :class="{ 'is-selected': selectedId === item.id }">
                {{ idx + 1 }}
              </span>
              <span class="sugg-label">{{ item.label }}</span>
            </div>
            <div class="sugg-card-actions" @click.stop>
              <button
                type="button"
                class="pp-btn pp-btn-ghost pp-btn-sm sugg-append-btn"
                title="追加到当前草稿框末尾"
                @click="$emit('append', item)"
              >
                <AppIcon name="plus" :size="11" />
                <span v-if="!compact">追加</span>
              </button>
            </div>
          </div>
          <p class="sugg-prompt">{{ item.prompt }}</p>
          <p v-if="item.rationale && !compact" class="sugg-rationale">{{ item.rationale }}</p>
        </article>

        <div v-if="!compact" class="sugg-tip">
          点击卡片或按数字键 <kbd>1</kbd>–<kbd>{{ prediction.suggestions.length }}</kbd> 填入草稿框，确认后再发送。
        </div>
      </div>

      <!-- Empty state -->
      <div v-else key="empty" class="sugg-empty">
        <div class="sugg-empty-mark" aria-hidden="true">
          <AppIcon name="sparkles" :size="18" />
        </div>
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
          </template>
        </p>
        <div v-if="hasTranscriptContext && canManualTrigger" class="sugg-empty-actions">
          <button
            type="button"
            class="pp-btn pp-btn-accent pp-btn-sm"
            :disabled="busy"
            @click="$emit('retry')"
          >
            <AppIcon name="sparkles" :size="12" />
            基于最近对话立即预测
          </button>
        </div>
      </div>
    </Transition>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type {
  PredictionState,
  PredictorMode,
  PromptSuggestion
} from '../../../src/shared/types.js';
import AppIcon from './AppIcon.vue';

const SKELETON_ROWS: ReadonlyArray<[string, string, string]> = [
  ['34%', '92%', '68%'],
  ['28%', '86%', '58%'],
  ['40%', '88%', '50%']
];

// Feature-detect CSS sibling-index() using a literal time unit (never var())
const supportsSiblingIndex =
  typeof CSS !== 'undefined' &&
  typeof CSS.supports === 'function' &&
  CSS.supports('animation-delay: calc(sibling-index() * 0.1s)');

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

const batchKey = computed(() => {
  const ids = props.prediction.suggestions.map((s) => s.id).join(',');
  return `${props.prediction.updatedAt ?? ''}|${ids}`;
});

const metaText = computed(() => {
  if (props.prediction.status === 'generating') return '';
  const parts: string[] = [];
  if (props.prediction.sourceModel) {
    parts.push(props.prediction.sourceModel);
  }
  if (typeof props.prediction.latencyMs === 'number' && props.prediction.latencyMs > 0) {
    parts.push(`${(props.prediction.latencyMs / 1000).toFixed(1)}s`);
  }
  return parts.join(' · ');
});

function fallbackSiblingStyle(idx: number): Record<string, string> | undefined {
  if (supportsSiblingIndex) return undefined;
  return { '--sibling-index': String(idx + 1) };
}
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
  padding: 0 2px;
}

.sugg-title-wrap {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.sugg-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--pp-text-secondary);
}

.sugg-count-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 17px;
  height: 17px;
  padding: 0 5px;
  border-radius: var(--pp-radius-pill);
  background: var(--pp-fill-subtle);
  color: var(--pp-text-secondary);
  font-size: 10.5px;
  font-weight: 600;
}

.sugg-meta {
  font-size: 11px;
  color: var(--pp-text-tertiary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* Error card */
.sugg-error {
  padding: 10px 12px;
  border-radius: var(--pp-radius-md);
  border: 1px solid color-mix(in srgb, var(--pp-danger-border) 75%, transparent);
  background: color-mix(in srgb, var(--pp-danger-bg) 82%, var(--pp-card));
  color: var(--pp-danger-text);
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: 12px;
}

.sugg-error-head {
  display: flex;
  align-items: flex-start;
  gap: 7px;
}

.sugg-error-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border-radius: var(--pp-radius-xs);
  background: color-mix(in srgb, var(--pp-danger-text) 14%, transparent);
  flex-shrink: 0;
  margin-top: 1px;
}

.sugg-error-text {
  line-height: 1.45;
  word-break: break-word;
}

.sugg-error-actions {
  display: flex;
  gap: 6px;
}

/* Loading state + shimmer cards */
.sugg-loading {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.sugg-loading-head {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 2px;
}

.sugg-loading-sparkle {
  display: inline-flex;
  color: var(--pp-accent-text);
}

@media (prefers-reduced-motion: no-preference) {
  .sugg-loading-sparkle {
    animation: pp-pulse-dot 1.2s ease-in-out infinite;
  }
}

.sugg-loading-label {
  font-size: 12px;
  font-weight: 500;
  color: var(--pp-text-secondary);
}

.sugg-progress-track {
  position: relative;
  height: 2px;
  border-radius: var(--pp-radius-pill);
  background: var(--pp-fill-subtle);
  overflow: hidden;
}

.sugg-progress-bar {
  position: absolute;
  inset: 0 auto 0 0;
  width: 38%;
  border-radius: var(--pp-radius-pill);
  background: var(--pp-accent);
  opacity: 0.78;
}

@media (prefers-reduced-motion: no-preference) {
  .sugg-progress-bar {
    animation: sugg-progress-slide 1.35s cubic-bezier(0.4, 0, 0.2, 1) infinite;
    will-change: transform;
  }
}

@keyframes sugg-progress-slide {
  0% {
    transform: translate3d(-110%, 0, 0);
  }
  100% {
    transform: translate3d(280%, 0, 0);
  }
}

.sugg-skeleton-card {
  padding: 11px 12px;
  border-radius: var(--pp-radius-md);
  border: 1px solid var(--pp-hairline);
  background: var(--pp-card);
  box-shadow: var(--pp-card-shadow);
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.sugg-skeleton-top {
  display: flex;
  align-items: center;
  gap: 7px;
}

.sugg-sk-badge {
  width: 19px;
  height: 19px;
  border-radius: var(--pp-radius-xs);
  flex-shrink: 0;
}

.sugg-sk-label {
  height: 12px;
}

.sugg-sk-line {
  height: 13px;
}

/* Suggestion cards */
.sugg-list {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.sugg-card {
  --stagger-step: 46ms;
  position: relative;
  padding: 10px 12px 10px 14px;
  border-radius: var(--pp-radius-md);
  border: 1px solid var(--pp-hairline);
  background: var(--pp-card);
  box-shadow: var(--pp-card-shadow);
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 5px;
  transition:
    background-color var(--pp-dur-fast) var(--pp-ease-modern),
    border-color var(--pp-dur-fast) var(--pp-ease-modern),
    box-shadow var(--pp-dur-fast) var(--pp-ease-modern),
    transform 160ms var(--pp-ease-modern);
}

/* Left accent indicator rail */
.sugg-card::before {
  content: '';
  position: absolute;
  left: 4px;
  top: 11px;
  bottom: 11px;
  width: 3px;
  border-radius: var(--pp-radius-pill);
  background: var(--pp-accent);
  opacity: 0;
  transform: scaleY(0.35);
  transition:
    opacity 180ms var(--pp-ease-modern),
    transform 220ms var(--pp-ease-modern);
}

.sugg-card:hover {
  border-color: color-mix(in srgb, var(--pp-accent) 32%, var(--pp-hairline));
  background: var(--pp-card-hover);
  box-shadow: var(--pp-card-shadow-hover);
  transform: translate3d(0, -1px, 0);
}

.sugg-card:hover::before {
  opacity: 0.65;
  transform: scaleY(0.75);
}

.sugg-card:active {
  transform: translate3d(0, 0, 0) scale(0.988);
}

.sugg-card.is-selected {
  border-color: color-mix(in srgb, var(--pp-accent) 52%, transparent);
  background: color-mix(in srgb, var(--pp-accent-soft) 72%, var(--pp-card));
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--pp-accent) 28%, transparent);
}

.sugg-card.is-selected::before {
  opacity: 1;
  transform: scaleY(1);
}

/* Staggered card entrance with sibling-index() + JS fallback */
@media (prefers-reduced-motion: no-preference) {
  .sugg-list > .sugg-card {
    animation: pp-card-enter 250ms var(--pp-ease-modern) both;
    animation-delay: calc((var(--sibling-index, 1) - 1) * var(--stagger-step));
  }

  @supports (animation-delay: calc(sibling-index() * 0.1s)) {
    .sugg-list > .sugg-card {
      animation-delay: calc((sibling-index() - 1) * var(--stagger-step));
    }
  }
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
  gap: 7px;
  min-width: 0;
}

.sugg-index {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 19px;
  height: 19px;
  border-radius: var(--pp-radius-xs);
  background: var(--pp-fill-subtle);
  font-size: 11px;
  font-weight: 600;
  color: var(--pp-text-secondary);
  flex-shrink: 0;
  transition:
    background-color var(--pp-dur-fast) var(--pp-ease-modern),
    color var(--pp-dur-fast) var(--pp-ease-modern),
    transform 180ms var(--pp-ease-modern);
}

.sugg-card:hover .sugg-index {
  background: var(--pp-accent-soft);
  color: var(--pp-accent-text);
}

.sugg-index.is-selected {
  background: var(--pp-inverse-bg);
  color: var(--pp-inverse-text);
}

@media (prefers-reduced-motion: no-preference) {
  .sugg-index.is-selected {
    animation: pp-pop-in 240ms var(--pp-ease-modern);
  }
}

.sugg-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--pp-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sugg-card-actions {
  flex-shrink: 0;
}

.sugg-append-btn {
  min-height: 22px;
  padding: 1px 7px;
  opacity: 0.68;
  transition:
    opacity var(--pp-dur-fast) var(--pp-ease-modern),
    background-color var(--pp-dur-fast) var(--pp-ease-modern),
    color var(--pp-dur-fast) var(--pp-ease-modern),
    transform 130ms var(--pp-ease-modern);
}

.sugg-card:hover .sugg-append-btn,
.sugg-card:focus-within .sugg-append-btn,
.sugg-card.is-selected .sugg-append-btn {
  opacity: 1;
}

@media (hover: none) {
  .sugg-append-btn {
    opacity: 1;
  }
}

.sugg-prompt {
  margin: 0;
  font-size: 12.8px;
  line-height: 1.5;
  color: var(--pp-text);
  white-space: pre-wrap;
  word-break: break-word;
}

.sugg-rationale {
  margin: 0;
  font-size: 11.5px;
  line-height: 1.42;
  color: var(--pp-text-secondary);
}

.sugg-tip {
  font-size: 11px;
  color: var(--pp-text-tertiary);
  padding: 2px 3px 0;
}

.sugg-tip kbd {
  display: inline-block;
  padding: 0 5px;
  border-radius: 4px;
  border: 1px solid var(--pp-hairline-strong);
  background: var(--pp-card);
  font-family: var(--pp-font-mono);
  font-size: 10.5px;
  line-height: 1.5;
}

/* Empty state */
.sugg-empty {
  padding: 22px 16px;
  border-radius: var(--pp-radius-md);
  border: 1px dashed var(--pp-hairline-strong);
  background: var(--pp-card);
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 7px;
}

.sugg-empty-mark {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border-radius: var(--pp-radius-md);
  background: var(--pp-accent-soft);
  color: var(--pp-accent-text);
  margin-bottom: 2px;
}

.sugg-empty-title {
  margin: 0;
  font-weight: 600;
  font-size: 13px;
  color: var(--pp-text);
}

.sugg-empty-desc {
  margin: 0;
  max-width: 320px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--pp-text-secondary);
}

.sugg-empty-actions {
  margin-top: 4px;
}

/* Compact density */
.sugg-section.is-compact .sugg-list {
  gap: 5px;
}

.sugg-section.is-compact .sugg-card {
  padding: 7px 10px 7px 11px;
  gap: 3px;
}

.sugg-section.is-compact .sugg-card::before {
  top: 7px;
  bottom: 7px;
}

.sugg-section.is-compact .sugg-prompt {
  font-size: 12px;
  line-height: 1.42;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.sugg-section.is-compact .sugg-skeleton-card {
  padding: 8px 10px;
  gap: 5px;
}

@media (prefers-reduced-motion: reduce) {
  .sugg-card:hover,
  .sugg-card:active {
    transform: none;
  }
}
</style>
