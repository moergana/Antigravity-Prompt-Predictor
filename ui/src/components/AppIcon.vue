<template>
  <svg
    class="pp-svg-icon"
    viewBox="0 0 16 16"
    :width="size"
    :height="size"
    fill="none"
    stroke="currentColor"
    :stroke-width="strokeWidth"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <template v-if="name === 'sparkles'">
      <path d="M8 1.8L9.4 5.6L13.2 7L9.4 8.4L8 12.2L6.6 8.4L2.8 7L6.6 5.6L8 1.8Z" />
      <path d="M12.6 10.7L13.1 12.1L14.5 12.6L13.1 13.1L12.6 14.5L12.1 13.1L10.7 12.6L12.1 12.1L12.6 10.7Z" />
    </template>

    <template v-else-if="name === 'refresh'">
      <path d="M13.5 8A5.5 5.5 0 1 1 11.9 4.1" />
      <path d="M13.5 2.5V5.2H10.8" />
    </template>

    <template v-else-if="name === 'settings'">
      <circle cx="8" cy="8" r="2.2" />
      <path
        d="M13 8c0-.32-.03-.63-.09-.93l1.34-1.05-1.15-1.99-1.58.64a5.1 5.1 0 0 0-1.6-.93L9.67 2H7.33l-.25 1.74a5.1 5.1 0 0 0-1.6.93L3.9 4.03 2.75 6.02l1.34 1.05A5.4 5.4 0 0 0 4 8c0 .32.03.63.09.93L2.75 9.98l1.15 1.99 1.58-.64c.49.39 1.03.71 1.6.93L7.33 14h2.34l.25-1.74c.57-.22 1.11-.54 1.6-.93l1.58.64 1.15-1.99-1.34-1.05c.06-.3.09-.61.09-.93Z"
      />
    </template>

    <template v-else-if="name === 'arrow-left'">
      <path d="M10.5 3.5L6 8l4.5 4.5" />
    </template>

    <template v-else-if="name === 'bolt'">
      <path d="M9 1.8L3.8 8.8H8L7 14.2L12.2 7.2H8L9 1.8Z" />
    </template>

    <template v-else-if="name === 'compact'">
      <path d="M2.5 4.5H13.5M2.5 8H13.5M2.5 11.5H13.5" />
    </template>

    <template v-else-if="name === 'standard'">
      <rect x="2.5" y="2.5" width="11" height="4.2" rx="1.2" />
      <rect x="2.5" y="9.3" width="11" height="4.2" rx="1.2" />
    </template>

    <template v-else-if="name === 'send'">
      <path d="M2.2 8H13.4" />
      <path d="M9 3.6L13.6 8L9 12.4" />
    </template>

    <template v-else-if="name === 'copy'">
      <rect x="5.4" y="5.4" width="8.2" height="8.2" rx="1.6" />
      <path d="M10.6 5.4V3.8A1.4 1.4 0 0 0 9.2 2.4H3.8A1.4 1.4 0 0 0 2.4 3.8V9.2A1.4 1.4 0 0 0 3.8 10.6H5.4" />
    </template>

    <template v-else-if="name === 'check'">
      <path d="M3.2 8.4L6.4 11.6L12.8 4.8" />
    </template>

    <template v-else-if="name === 'paperclip'">
      <path
        d="M12.6 7.5L7.3 12.8a3.2 3.2 0 0 1-4.5-4.5l5.9-5.9a2.1 2.1 0 0 1 3 3l-5.8 5.8a1 1 0 0 1-1.4-1.4L9.7 4.6"
      />
    </template>

    <template v-else-if="name === 'trash'">
      <path d="M3.2 4.4H12.8" />
      <path d="M6 4.4V3A1 1 0 0 1 7 2H9A1 1 0 0 1 10 3V4.4" />
      <path d="M4.4 4.4L5 12.8A1.2 1.2 0 0 0 6.2 14H9.8A1.2 1.2 0 0 0 11 12.8L11.6 4.4" />
    </template>

    <template v-else-if="name === 'plus'">
      <path d="M8 3.2V12.8M3.2 8H12.8" />
    </template>

    <template v-else-if="name === 'x'">
      <path d="M4 4L12 12M12 4L4 12" />
    </template>

    <template v-else-if="name === 'chevron-down'">
      <path d="M4.2 6.2L8 10L11.8 6.2" />
    </template>

    <template v-else-if="name === 'search'">
      <circle cx="7.2" cy="7.2" r="4.4" />
      <path d="M10.5 10.5L13.6 13.6" />
    </template>

    <template v-else-if="name === 'alert'">
      <path d="M8 2.4L14 13.2H2L8 2.4Z" />
      <path d="M8 6.4V9.4" />
      <circle cx="8" cy="11.4" r="0.6" fill="currentColor" stroke="none" />
    </template>

    <template v-else-if="name === 'key'">
      <circle cx="5.6" cy="7.8" r="2.8" />
      <path d="M8.4 7.8H14M11.6 7.8V10.2M13.6 7.8V9.6" />
    </template>

    <template v-else-if="name === 'terminal'">
      <rect x="2" y="2.8" width="12" height="10.4" rx="1.8" />
      <path d="M4.8 6.2L7 8.1L4.8 10" />
      <path d="M8.6 10H11.2" />
    </template>

    <template v-else-if="name === 'sliders'">
      <path d="M2.5 4.5H13.5M2.5 8H13.5M2.5 11.5H13.5" />
      <circle cx="5.5" cy="4.5" r="1.4" fill="var(--pp-card)" />
      <circle cx="10.5" cy="8" r="1.4" fill="var(--pp-card)" />
      <circle cx="6.5" cy="11.5" r="1.4" fill="var(--pp-card)" />
    </template>

    <template v-else-if="name === 'layers'">
      <path d="M8 2.4L13.6 5.4L8 8.4L2.4 5.4L8 2.4Z" />
      <path d="M2.4 8.2L8 11.2L13.6 8.2" />
      <path d="M2.4 10.8L8 13.8L13.6 10.8" />
    </template>

    <template v-else-if="name === 'eye'">
      <path d="M1.8 8C3.1 5.4 5.3 4 8 4s4.9 1.4 6.2 4c-1.3 2.6-3.5 4-6.2 4S3.1 10.6 1.8 8Z" />
      <circle cx="8" cy="8" r="1.8" />
    </template>

    <template v-else-if="name === 'eye-off'">
      <path d="M2.2 2.2L13.8 13.8" />
      <path d="M6.6 6.6A2 2 0 0 0 9.4 9.4" />
      <path d="M4.4 4.8A6.8 6.8 0 0 0 1.8 8C3.1 10.5 5.3 12 8 12c1.1 0 2.2-.3 3.1-.8" />
      <path d="M6.9 4.1c.4-.1.7-.1 1.1-.1 2.7 0 4.9 1.5 6.2 4-.5.9-1.1 1.7-1.9 2.3" />
    </template>

    <template v-else-if="name === 'keyboard'">
      <rect x="1.8" y="3.5" width="12.4" height="9" rx="1.8" />
      <path d="M4.4 6.4H5.2M7.6 6.4H8.4M10.8 6.4H11.6M4.4 9.6H11.6" />
    </template>

    <template v-else-if="name === 'history'">
      <path d="M2.6 8A5.4 5.4 0 1 0 4.2 4.2" />
      <path d="M2.4 2.8V5.2H4.8" />
      <path d="M8 5.2V8.2L10.1 9.5" />
    </template>

    <template v-else-if="name === 'folder'">
      <path d="M2 4.2A1.4 1.4 0 0 1 3.4 2.8H6.2L7.6 4.4H12.6A1.4 1.4 0 0 1 14 5.8V11.8A1.4 1.4 0 0 1 12.6 13.2H3.4A1.4 1.4 0 0 1 2 11.8V4.2Z" />
    </template>

    <template v-else-if="name === 'file'">
      <path d="M4 2.2H9.2L12.6 5.6V12.6A1.2 1.2 0 0 1 11.4 13.8H4.6A1.2 1.2 0 0 1 3.4 12.6V3.4A1.2 1.2 0 0 1 4.6 2.2Z" />
      <path d="M9.2 2.2V5.6H12.6" />
    </template>

    <template v-else-if="name === 'message'">
      <path d="M2.5 3.6A1.4 1.4 0 0 1 3.9 2.2H12.1A1.4 1.4 0 0 1 13.5 3.6V9.8A1.4 1.4 0 0 1 12.1 11.2H6.4L3.4 13.6V11.2H3.9A1.4 1.4 0 0 1 2.5 9.8V3.6Z" />
    </template>

    <template v-else-if="name === 'at'">
      <circle cx="8" cy="8" r="2.5" />
      <path d="M10.5 5.5V8.6A1.8 1.8 0 0 0 14 8.6V8A6 6 0 1 0 10.6 13.4" />
    </template>

    <template v-else-if="name === 'slash'">
      <path d="M10.8 2.6L5.2 13.4" />
    </template>
  </svg>
</template>

<script setup lang="ts">
export type AppIconName =
  | 'sparkles'
  | 'refresh'
  | 'settings'
  | 'arrow-left'
  | 'bolt'
  | 'compact'
  | 'standard'
  | 'send'
  | 'copy'
  | 'check'
  | 'paperclip'
  | 'trash'
  | 'plus'
  | 'x'
  | 'chevron-down'
  | 'search'
  | 'alert'
  | 'key'
  | 'terminal'
  | 'sliders'
  | 'layers'
  | 'eye'
  | 'eye-off'
  | 'keyboard'
  | 'history'
  | 'folder'
  | 'file'
  | 'message'
  | 'at'
  | 'slash';

withDefaults(
  defineProps<{
    name: AppIconName;
    size?: number;
    strokeWidth?: number;
  }>(),
  {
    size: 14,
    strokeWidth: 1.6
  }
);
</script>

<style scoped>
.pp-svg-icon {
  display: inline-block;
  vertical-align: middle;
  flex-shrink: 0;
}
</style>
