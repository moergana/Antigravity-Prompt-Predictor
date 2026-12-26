<template>
  <div
    class="pp-seg"
    :class="[`pp-seg--${size}`, { 'is-full': fullWidth, 'is-disabled': disabled }]"
    :style="trackStyle"
    role="radiogroup"
    :aria-label="ariaLabel"
  >
    <span class="pp-seg-glider" aria-hidden="true"></span>
    <button
      v-for="opt in options"
      :key="String(opt.value)"
      type="button"
      role="radio"
      class="pp-seg-btn"
      :class="{ 'is-active': modelValue === opt.value }"
      :aria-checked="modelValue === opt.value ? 'true' : 'false'"
      :disabled="disabled || opt.disabled"
      :title="opt.title"
      @click="select(opt.value)"
    >
      <span class="pp-seg-label">{{ opt.label }}</span>
    </button>
  </div>
</template>

<script setup lang="ts" generic="T extends string | number">
import { computed } from 'vue';

export interface SegmentedOption<V extends string | number = string> {
  value: V;
  label: string;
  title?: string;
  disabled?: boolean;
}

const props = withDefaults(
  defineProps<{
    modelValue: T;
    options: Array<SegmentedOption<T>>;
    ariaLabel?: string;
    size?: 'sm' | 'md';
    fullWidth?: boolean;
    disabled?: boolean;
  }>(),
  {
    size: 'md',
    fullWidth: true,
    disabled: false
  }
);

const emit = defineEmits<{
  (e: 'update:modelValue', value: T): void;
}>();

const activeIndex = computed(() => {
  const idx = props.options.findIndex((o) => o.value === props.modelValue);
  return idx >= 0 ? idx : 0;
});

const trackStyle = computed(() => ({
  '--seg-count': String(Math.max(props.options.length, 1)),
  '--seg-index': String(activeIndex.value)
}));

function select(value: T) {
  if (props.disabled || value === props.modelValue) return;
  emit('update:modelValue', value);
}
</script>

<style scoped>
.pp-seg {
  --seg-pad: 3px;
  position: relative;
  display: inline-grid;
  grid-template-columns: repeat(var(--seg-count, 2), minmax(0, 1fr));
  align-items: center;
  padding: var(--seg-pad);
  border-radius: var(--pp-radius-sm);
  background: var(--pp-track-bg);
  user-select: none;
  overflow: hidden;
}

.pp-seg.is-full {
  display: grid;
  width: 100%;
}

.pp-seg.is-disabled {
  opacity: 0.55;
}

.pp-seg-glider {
  position: absolute;
  top: var(--seg-pad);
  bottom: var(--seg-pad);
  left: var(--seg-pad);
  width: calc((100% - (var(--seg-pad) * 2)) / var(--seg-count, 2));
  border-radius: calc(var(--pp-radius-sm) - 2px);
  background: var(--pp-glider-bg);
  box-shadow: var(--pp-glider-shadow);
  transform: translate3d(calc(var(--seg-index, 0) * 100%), 0, 0);
  pointer-events: none;
  z-index: 0;
  transition: transform 230ms var(--pp-ease-modern);
}

.pp-seg-btn {
  position: relative;
  z-index: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 0;
  min-height: 24px;
  padding: 2px 7px;
  border: none;
  border-radius: calc(var(--pp-radius-sm) - 2px);
  background: transparent;
  color: var(--pp-text-secondary);
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition:
    color var(--pp-dur-fast) var(--pp-ease-modern),
    transform 130ms var(--pp-ease-modern);
}

.pp-seg--sm .pp-seg-btn {
  min-height: 22px;
  padding: 2px 5px;
  font-size: 11px;
}

.pp-seg-btn:hover:not(:disabled) {
  color: var(--pp-text);
}

.pp-seg-btn:active:not(:disabled) {
  transform: scale(0.96);
}

.pp-seg-btn.is-active {
  color: var(--pp-accent-text);
  font-weight: 600;
}

.pp-seg-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

@media (prefers-reduced-motion: reduce) {
  .pp-seg-glider {
    transition: none;
  }

  .pp-seg-btn:active:not(:disabled) {
    transform: none;
  }
}
</style>
