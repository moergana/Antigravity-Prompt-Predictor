<template>
  <section v-if="shouldShow" class="agy-banner" role="alert">
    <div class="agy-banner-header">
      <span class="agy-banner-icon">{{ !agyStatus.installed ? '⚠️' : !agyStatus.authenticated ? '🔐' : '❌' }}</span>
      <strong>
        {{
          !agyStatus.installed
            ? '未检测到 Antigravity CLI (agy)'
            : agyStatus.models.length === 0
              ? '未能获取到订阅模型列表'
              : 'agy CLI 尚未完成账号登录'
        }}
      </strong>
    </div>
    <p class="agy-banner-desc">
      {{ agyStatus.message }}
    </p>
    <p class="agy-banner-hint" v-if="!agyStatus.installed">
      模式 2 依赖本机 <code>agy</code> CLI 调用当前订阅模型。请先安装 Antigravity CLI，或一键切换至其他免装 CLI 模式：
    </p>
    <p class="agy-banner-hint" v-else>
      请在终端执行 <code>agy</code> 完成账号登录后点击「重新检测」，或先切换到其他模式：
    </p>
    <div class="agy-banner-actions">
      <button class="pp-btn pp-btn-sm" :disabled="busy" @click="$emit('recheck')">
        重新检测 agy
      </button>
      <button
        class="pp-btn pp-btn-primary pp-btn-sm"
        :disabled="busy"
        @click="$emit('switch-builtin')"
      >
        切换至模式 1A（零依赖）
      </button>
      <button class="pp-btn pp-btn-sm" :disabled="busy" @click="$emit('open-custom-api')">
        配置模式 3（自定义 API）
      </button>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { AgyEnvironmentStatus, PredictorMode } from '../../../src/shared/types.js';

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
</script>

<style scoped>
.agy-banner {
  padding: 10px 12px;
  border-radius: 9px;
  border: 1px solid var(--pp-warn-border);
  background: var(--pp-warn-bg);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.agy-banner-header {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--pp-warn-text);
  font-size: 12.5px;
}

.agy-banner-desc,
.agy-banner-hint {
  margin: 0;
  font-size: 12px;
  color: var(--pp-text);
}

.agy-banner-hint {
  color: var(--pp-text-secondary);
}

.agy-banner-hint code {
  padding: 1px 4px;
  border-radius: 4px;
  background: var(--pp-surface-alt);
  font-size: 11.5px;
}

.agy-banner-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 2px;
}
</style>
