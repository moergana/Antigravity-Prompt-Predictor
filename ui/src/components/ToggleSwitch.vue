<template>
  <label class="pp-switch-row" :class="{ 'is-disabled': disabled }">
    <span class="pp-switch-copy">
      <span class="pp-switch-label">{{ label }}</span>
      <span v-if="description" class="pp-switch-desc">{{ description }}</span>
    </span>
    <span class="pp-switch-track" :class="{ 'is-on': modelValue }">
      <input
        type="checkbox"
        role="switch"
        class="pp-switch-input"
        :checked="modelValue"
        :aria-checked="modelValue ? 'true' : 'false'"
        :disabled="disabled"
        @change="onChange"
      />
      <span class="pp-switch-thumb" aria-hidden="true"></span>
    </span>
  </label>
</template>

<script setup lang="ts">
const props = withDefaults(
  defineProps<{
    modelValue: boolean;
    label: string;
    description?: string;
    disabled?: boolean;
  }>(),
  {
    disabled: false
  }
);

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void;
}>();

function onChange(event: Event) {
  if (props.disabled) return;
  emit('update:modelValue', (event.target as HTMLInputElement).checked);
}
</script>

<style scoped>
.pp-switch-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  cursor: pointer;
  user-select: none;
}

.pp-switch-row.is-disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.pp-switch-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.pp-switch-label {
  font-size: 12.5px;
  font-weight: 500;
  color: var(--pp-text);
  line-height: 1.35;
}

.pp-switch-desc {
  font-size: 11px;
  color: var(--pp-text-tertiary);
  line-height: 1.4;
}

.pp-switch-track {
  position: relative;
  display: inline-flex;
  align-items: center;
  width: 34px;
  height: 20px;
  padding: 2px;
  border-radius: var(--pp-radius-pill);
  background: var(--pp-fill-active);
  flex-shrink: 0;
  transition:
    background-color 200ms var(--pp-ease-modern),
    box-shadow 180ms var(--pp-ease-modern);
}

.pp-switch-track.is-on {
  background: var(--pp-accent);
}

.pp-switch-track:has(.pp-switch-input:focus-visible) {
  box-shadow: var(--pp-focus-ring);
}

.pp-switch-input {
  position: absolute;
  inset: 0;
  opacity: 0;
  margin: 0;
  cursor: inherit;
}

.pp-switch-thumb {
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: #ffffff;
  box-shadow: 0 1px 3px rgb(0 0 0 / 0.24);
  transform: translate3d(0, 0, 0);
  transition: transform 220ms var(--pp-ease-modern);
}

.pp-switch-track.is-on .pp-switch-thumb {
  transform: translate3d(14px, 0, 0);
}

.pp-switch-row:active:not(.is-disabled) .pp-switch-thumb {
  transform: translate3d(0, 0, 0) scale(0.92);
}

.pp-switch-row:active:not(.is-disabled) .pp-switch-track.is-on .pp-switch-thumb {
  transform: translate3d(14px, 0, 0) scale(0.92);
}

@media (prefers-reduced-motion: reduce) {
  .pp-switch-track,
  .pp-switch-thumb {
    transition: none;
  }
}
</style>
