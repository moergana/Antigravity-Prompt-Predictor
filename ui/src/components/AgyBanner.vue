<template>
  <Transition name="pp-collapse">
    <section v-if="shouldShow" class="agy-banner" role="alert">
      <div class="agy-banner-header">
        <span class="agy-banner-icon" aria-hidden="true">
          <AppIcon :name="iconName" :size="14" />
        </span>
        <strong class="agy-banner-title">{{ titleText }}</strong>
      </div>
      <p class="agy-banner-desc">
        {{ agyStatus.message }}
      </p>
      <p v-if="!agyStatus.installed" class="agy-banner-hint">
        「订阅账号模型」依赖本机 <code>agy</code> CLI 调用当前订阅模型。请先安装 Antigravity CLI，或一键切换至免装 CLI 方案：
      </p>
      <p v-else class="agy-banner-hint">
        请在终端执行 <code>agy</code> 完成账号登录后点击「重新检测」，或先切换到其他方式：
      </p>
      <div class="agy-banner-actions">
        <button type="button" class="pp-btn pp-btn-sm" :disabled="busy" @click="$emit('recheck')">
          <span :class="{ 'pp-spinning': busy }">
            <AppIcon name="refresh" :size="12" />
          </span>
          重新检测 agy
        </button>
        <button
          type="button"
          class="pp-btn pp-btn-primary pp-btn-sm"
          :disabled="busy"
          @click="$emit('switch-builtin')"
        >
          切换至主对话生成（零依赖）
        </button>
        <button
          type="button"
          class="pp-btn pp-btn-sm"
          :disabled="busy"
          @click="$emit('open-custom-api')"
        >
          配置自定义外部 API
        </button>
      </div>
    </section>
  </Transition>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { AgyEnvironmentStatus, PredictorMode } from '../../../src/shared/types.js';
import AppIcon, { type AppIconName } from './AppIcon.vue';

const props = defineProps<{
  mode: PredictorMode;
  agyStatus: AgyEnvironmentStatus;
  busy: boolean;
}>();

defineEmits<{
  (e: 'recheck'): void;
  (e: 'switch-builtin'): void;
  (e: 'open-custom-api'): void;
}>();

const shouldShow = computed(() => {
  if (props.mode !== 'subscription') return false;
  if (!props.agyStatus.checkedAt) return false;
  return (
    !props.agyStatus.installed ||
    !props.agyStatus.authenticated ||
    props.agyStatus.models.length === 0
  );
});

const iconName = computed<AppIconName>(() => {
  if (!props.agyStatus.installed) return 'terminal';
  if (!props.agyStatus.authenticated) return 'key';
  return 'alert';
});

const titleText = computed(() => {
  if (!props.agyStatus.installed) return '未检测到 Antigravity CLI (agy)';
  if (props.agyStatus.models.length === 0) return '未能获取到订阅模型列表';
  return 'agy CLI 尚未完成账号登录';
});
</script>

<style scoped>
.agy-banner {
  padding: 11px 12px;
  border-radius: var(--pp-radius-md);
  border: 1px solid color-mix(in srgb, var(--pp-warn-border) 75%, transparent);
  background: color-mix(in srgb, var(--pp-warn-bg) 82%, var(--pp-card));
  box-shadow: var(--pp-card-shadow);
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.agy-banner-header {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--pp-warn-text);
}

.agy-banner-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border-radius: var(--pp-radius-sm);
  background: color-mix(in srgb, var(--pp-warn-text) 14%, transparent);
  color: var(--pp-warn-text);
  flex-shrink: 0;
}

.agy-banner-title {
  font-size: 12.5px;
  font-weight: 600;
  line-height: 1.3;
}

.agy-banner-desc,
.agy-banner-hint {
  margin: 0;
  font-size: 12px;
  line-height: 1.48;
  color: var(--pp-text);
}

.agy-banner-hint {
  color: var(--pp-text-secondary);
}

.agy-banner-hint code {
  padding: 1px 5px;
  border-radius: var(--pp-radius-xs);
  background: var(--pp-fill-hover);
  font-family: var(--pp-font-mono);
  font-size: 11px;
}

.agy-banner-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 2px;
}
</style>
