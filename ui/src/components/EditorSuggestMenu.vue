<template>
  <Transition name="pp-suggest-pop">
    <div
      v-if="open"
      class="esm-menu"
      role="listbox"
      :aria-label="type === 'file' ? '选择工作区文件' : '选择 Skill 或内置命令'"
      @mousedown.prevent
    >
      <div class="esm-head">
        <span class="esm-head-title">
          <AppIcon :name="type === 'file' ? 'at' : 'slash'" :size="12" class="esm-head-icon" />
          {{ type === 'file' ? '引用工作区文件' : '调用 Skill 与命令' }}
          <span v-if="type === 'file' && workspaceLabel" class="esm-ws-tag">{{ workspaceLabel }}</span>
        </span>
        <span class="esm-head-hint">↑↓ · ↵ 插入</span>
      </div>

      <div v-if="loading && itemCount === 0" class="esm-state">
        <span class="pp-spinning" aria-hidden="true">
          <AppIcon name="refresh" :size="12" />
        </span>
        <span>{{ type === 'file' ? '正在扫描工作区文件…' : '正在加载 Skill 与命令列表…' }}</span>
      </div>

      <div v-else-if="itemCount === 0" class="esm-state">
        <template v-if="type === 'file'">
          {{ query ? `未找到匹配“${query}”的文件` : '当前工作区暂无可引用的文件' }}
        </template>
        <template v-else>
          {{ query ? `未找到匹配“/${query}”的 Skill 或命令` : '未检测到可用的 Skill 或命令' }}
        </template>
      </div>

      <div v-else ref="listRef" class="esm-list">
        <!-- File items -->
        <template v-if="type === 'file'">
          <button
            v-for="(item, idx) in fileItems"
            :key="item.fullPath"
            :ref="(el) => setItemRef(el, idx)"
            type="button"
            role="option"
            class="esm-item"
            :class="{ 'is-active': idx === activeIndex }"
            :aria-selected="idx === activeIndex ? 'true' : 'false'"
            @mouseenter="$emit('hover-index', idx)"
            @click="$emit('select-file', item)"
          >
            <span class="esm-item-icon" :class="{ 'is-dir': item.kind === 'dir' }" aria-hidden="true">
              <AppIcon :name="item.kind === 'dir' ? 'folder' : 'file'" :size="13" />
            </span>
            <span class="esm-item-main">
              <span class="esm-item-top">
                <span class="esm-item-name">{{ item.name }}</span>
                <span v-if="item.kind === 'dir'" class="esm-badge">目录</span>
              </span>
              <span v-if="parentPath(item.relativePath)" class="esm-item-sub esm-mono">
                {{ parentPath(item.relativePath) }}
              </span>
            </span>
          </button>
        </template>

        <!-- Slash skill/command items -->
        <template v-else>
          <button
            v-for="(item, idx) in slashItems"
            :key="`${item.source}:${item.name}`"
            :ref="(el) => setItemRef(el, idx)"
            type="button"
            role="option"
            class="esm-item"
            :class="{ 'is-active': idx === activeIndex }"
            :aria-selected="idx === activeIndex ? 'true' : 'false'"
            @mouseenter="$emit('hover-index', idx)"
            @click="$emit('select-slash', item)"
          >
            <span
              class="esm-item-icon"
              :class="item.requiresCopy ? 'is-cmd' : 'is-skill'"
              aria-hidden="true"
            >
              <AppIcon :name="item.requiresCopy ? 'terminal' : 'sparkles'" :size="12" />
            </span>
            <span class="esm-item-main">
              <span class="esm-item-top">
                <span class="esm-item-name esm-mono">/{{ item.name }}</span>
                <span class="esm-badges">
                  <span class="esm-badge">{{ item.sourceLabel }}</span>
                  <span v-if="item.requiresCopy" class="esm-badge is-warn">需复制</span>
                </span>
              </span>
              <span v-if="item.description" class="esm-item-sub">{{ item.description }}</span>
            </span>
          </button>
        </template>
      </div>
    </div>
  </Transition>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import type { SlashCommandItem, WorkspaceFileItem } from '../../../src/shared/types.js';
import AppIcon from './AppIcon.vue';

const props = defineProps<{
  open: boolean;
  type: 'file' | 'slash';
  query: string;
  loading: boolean;
  activeIndex: number;
  workspaceCwd?: string;
  fileItems: WorkspaceFileItem[];
  slashItems: SlashCommandItem[];
}>();

defineEmits<{
  (e: 'hover-index', idx: number): void;
  (e: 'select-file', item: WorkspaceFileItem): void;
  (e: 'select-slash', item: SlashCommandItem): void;
}>();

const listRef = ref<HTMLDivElement | null>(null);
const itemEls = new Map<number, HTMLElement>();

const itemCount = computed(() =>
  props.type === 'file' ? props.fileItems.length : props.slashItems.length
);

const workspaceLabel = computed(() => {
  const cwd = (props.workspaceCwd || '').replace(/[\\/]+$/, '');
  if (!cwd) return '';
  const idx = Math.max(cwd.lastIndexOf('/'), cwd.lastIndexOf('\\'));
  return idx >= 0 ? cwd.slice(idx + 1) : cwd;
});

function setItemRef(el: unknown, idx: number) {
  if (el instanceof HTMLElement) {
    itemEls.set(idx, el);
  } else {
    itemEls.delete(idx);
  }
}

function parentPath(relPath: string): string {
  const norm = relPath.replace(/\\/g, '/');
  const idx = norm.lastIndexOf('/');
  return idx > 0 ? norm.slice(0, idx) : '';
}

watch(
  () => [props.open, props.activeIndex] as const,
  async ([isOpen, idx]) => {
    if (!isOpen) return;
    await nextTick();
    itemEls.get(idx)?.scrollIntoView({ block: 'nearest' });
  }
);
</script>

<style scoped>
.esm-menu {
  position: absolute;
  left: 0;
  right: 0;
  bottom: calc(100% + 7px);
  z-index: 50;
  display: flex;
  flex-direction: column;
  max-height: 256px;
  border-radius: var(--pp-radius-lg);
  border: 1px solid var(--pp-hairline-strong);
  background: var(--pp-card);
  color: var(--pp-text);
  box-shadow: var(--pp-shadow-popover);
  overflow: hidden;
  transform-origin: bottom center;
}

.esm-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 10px 6px;
  border-bottom: 1px solid var(--pp-hairline);
  flex-shrink: 0;
}

.esm-head-title {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--pp-text);
  min-width: 0;
}

.esm-head-icon {
  color: var(--pp-accent-text);
}

.esm-ws-tag {
  padding: 0 5px;
  border-radius: var(--pp-radius-xs);
  background: var(--pp-fill-subtle);
  color: var(--pp-text-secondary);
  font-family: var(--pp-font-mono);
  font-size: 10px;
  font-weight: 500;
  max-width: 115px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.esm-head-hint {
  font-size: 10.5px;
  color: var(--pp-text-tertiary);
  white-space: nowrap;
  flex-shrink: 0;
}

.esm-state {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  padding: 16px 12px;
  font-size: 12px;
  color: var(--pp-text-secondary);
}

.esm-list {
  overflow-y: auto;
  padding: 4px 5px 5px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.esm-item {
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
    background-color var(--pp-dur-instant) var(--pp-ease-modern),
    border-color var(--pp-dur-instant) var(--pp-ease-modern);
}

.esm-item.is-active {
  background: var(--pp-accent-soft);
  border-color: color-mix(in srgb, var(--pp-accent) 26%, transparent);
}

.esm-item-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border-radius: var(--pp-radius-xs);
  background: var(--pp-fill-subtle);
  color: var(--pp-text-secondary);
  flex-shrink: 0;
  margin-top: 1px;
}

.esm-item-icon.is-dir {
  color: var(--pp-accent-text);
  background: var(--pp-accent-soft);
}

.esm-item-icon.is-skill {
  color: var(--pp-accent-text);
  background: var(--pp-accent-soft);
}

.esm-item-icon.is-cmd {
  color: var(--pp-warn-text);
  background: var(--pp-warn-bg);
}

.esm-item-main {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
  flex: 1;
}

.esm-item-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  min-width: 0;
}

.esm-item-name {
  font-size: 12px;
  font-weight: 600;
  color: var(--pp-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.esm-item.is-active .esm-item-name {
  color: var(--pp-accent-text);
}

.esm-badges {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.esm-badge {
  padding: 0 5px;
  border-radius: var(--pp-radius-pill);
  background: var(--pp-fill-hover);
  color: var(--pp-text-secondary);
  font-size: 10px;
  font-weight: 500;
  line-height: 1.55;
  white-space: nowrap;
}

.esm-badge.is-warn {
  background: var(--pp-warn-bg);
  color: var(--pp-warn-text);
  font-weight: 600;
}

.esm-item-sub {
  font-size: 11px;
  line-height: 1.38;
  color: var(--pp-text-tertiary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.esm-mono {
  font-family: var(--pp-font-mono);
}

/* Smooth pop-in animation */
.pp-suggest-pop-enter-active,
.pp-suggest-pop-leave-active {
  transition:
    opacity 150ms var(--pp-ease-modern),
    transform 185ms var(--pp-ease-modern);
}

.pp-suggest-pop-enter-from,
.pp-suggest-pop-leave-to {
  opacity: 0;
  transform: translate3d(0, 6px, 0) scale(0.98);
}

@media (prefers-reduced-motion: reduce) {
  .pp-suggest-pop-enter-from,
  .pp-suggest-pop-leave-to {
    transform: none;
  }

  .pp-suggest-pop-enter-active,
  .pp-suggest-pop-leave-active {
    transition: opacity 100ms ease-out;
  }
}
</style>
