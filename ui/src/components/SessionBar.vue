<template>
  <div ref="rootRef" class="sb-root">
    <div class="sb-bar">
      <button
        type="button"
        class="sb-select-btn"
        :class="{ 'is-open': isOpen, 'is-unmatched': !activeSession }"
        aria-haspopup="listbox"
        :aria-expanded="isOpen ? 'true' : 'false'"
        :title="activeSession ? `当前展示：${activeSession.title}（点击切换或管理已保存会话）` : '当前会话暂无候选，点击浏览已保存会话'"
        @click="toggleOpen"
      >
        <span
          class="sb-dot"
          :class="activeSession ? sessionDotClass(activeSession.status) : 'is-idle'"
          aria-hidden="true"
        ></span>
        <span class="sb-current-title">
          {{ activeSession ? activeSession.title : '当前会话暂无候选（选择已存会话）' }}
        </span>
        <span class="sb-meta-pill">
          {{ activeSession ? `${activeSession.suggestionCount} 条` : `共 ${sessions.length} 个` }}
        </span>
        <span v-if="activeSession && sessions.length > 1" class="sb-total-badge">
          {{ sessions.length }}
        </span>
        <span class="sb-chevron" aria-hidden="true">
          <AppIcon name="chevron-down" :size="12" :stroke-width="1.8" />
        </span>
      </button>

      <button
        v-if="showFollowLatest"
        type="button"
        class="sb-action-btn sb-follow-btn"
        title="切回当前正在浏览的对话会话"
        @click="handleFollowCurrent"
      >
        跟随当前
      </button>

      <button
        v-if="activeSession"
        type="button"
        class="sb-action-btn sb-bar-del-btn"
        :disabled="busy"
        title="删除当前会话的候选提示词（从磁盘移除）"
        aria-label="删除当前会话的候选提示词"
        @click="handleDelete(activeSession)"
      >
        <AppIcon name="trash" :size="12" />
      </button>
    </div>

    <Transition name="pp-fade-slide">
      <div
        v-if="isOpen"
        class="sb-dropdown"
        role="listbox"
        aria-label="已保存候选提示词的会话列表"
      >
        <div class="sb-drop-head">
          <span class="sb-drop-title">已保存候选的会话（{{ sessions.length }}）</span>
          <button
            type="button"
            class="sb-drop-close"
            aria-label="收起会话列表"
            @click="closeDropdown"
          >
            <AppIcon name="x" :size="12" />
          </button>
        </div>

        <div v-if="sessions.length > 5" class="sb-search-outer">
          <div class="sb-search-wrap">
            <AppIcon name="search" :size="12" class="sb-search-icon" />
            <input
              ref="searchInputRef"
              v-model="searchQuery"
              type="search"
              class="sb-search-input"
              placeholder="搜索会话名称、最近对话或工作区…"
              aria-label="筛选会话"
            />
            <button
              v-if="searchQuery"
              type="button"
              class="sb-search-clear"
              aria-label="清空搜索"
              @click="searchQuery = ''"
            >
              <AppIcon name="x" :size="11" />
            </button>
          </div>
        </div>

        <div class="sb-option-list">
          <div
            v-for="session in filteredSessions"
            :key="session.conversationId"
            class="sb-option-row"
            :class="{ 'is-active': session.conversationId === activeConversationId }"
          >
            <button
              type="button"
              role="option"
              class="sb-option-main"
              :aria-selected="session.conversationId === activeConversationId ? 'true' : 'false'"
              @click="handleSelect(session.conversationId)"
            >
              <div class="sb-option-top">
                <span class="sb-dot" :class="sessionDotClass(session.status)" aria-hidden="true"></span>
                <span class="sb-option-title">{{ session.title }}</span>
                <span
                  v-if="hostFocusedConversationId && session.conversationId === hostFocusedConversationId"
                  class="sb-host-tag"
                >
                  当前
                </span>
                <span class="sb-option-count">{{ session.suggestionCount }} 条</span>
                <AppIcon
                  v-if="session.conversationId === activeConversationId"
                  name="check"
                  :size="12"
                  :stroke-width="2"
                  class="sb-option-check"
                />
              </div>
              <div v-if="session.recentContent || session.cwd" class="sb-option-sub">
                {{ session.recentContent || session.cwd }}
              </div>
            </button>

            <button
              type="button"
              class="sb-row-del-btn"
              :disabled="busy"
              :title="`从磁盘删除「${session.title}」的候选提示词`"
              :aria-label="`删除会话 ${session.title} 的候选提示词`"
              @click.stop="handleDelete(session)"
            >
              <AppIcon name="trash" :size="12" />
            </button>
          </div>

          <div v-if="filteredSessions.length === 0" class="sb-empty">
            未找到匹配“{{ searchQuery }}”的会话
          </div>
        </div>
      </div>
    </Transition>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { ConversationSessionSummary, PredictionStatus } from '../../../src/shared/types.js';
import AppIcon from './AppIcon.vue';

const props = defineProps<{
  sessions: ConversationSessionSummary[];
  activeConversationId?: string;
  hostFocusedConversationId?: string;
  showFollowLatest: boolean;
  busy?: boolean;
}>();

const emit = defineEmits<{
  (e: 'select', conversationId: string): void;
  (e: 'delete', session: ConversationSessionSummary): void;
}>();

const rootRef = ref<HTMLDivElement | null>(null);
const searchInputRef = ref<HTMLInputElement | null>(null);
const isOpen = ref(false);
const searchQuery = ref('');

const activeSession = computed(() => {
  if (!props.activeConversationId) return undefined;
  return props.sessions.find((s) => s.conversationId === props.activeConversationId);
});

const filteredSessions = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  if (!q) return props.sessions;
  return props.sessions.filter(
    (s) =>
      s.title.toLowerCase().includes(q) ||
      (s.recentContent ?? '').toLowerCase().includes(q) ||
      (s.cwd ?? '').toLowerCase().includes(q) ||
      s.conversationId.toLowerCase().includes(q)
  );
});

watch(
  () => props.sessions.length,
  (len) => {
    if (len === 0) {
      closeDropdown();
    }
  }
);

function closeDropdown() {
  isOpen.value = false;
  searchQuery.value = '';
}

async function toggleOpen() {
  if (isOpen.value) {
    closeDropdown();
    return;
  }
  isOpen.value = true;
  if (props.sessions.length > 5) {
    await nextTick();
    searchInputRef.value?.focus();
  }
}

function handleSelect(conversationId: string) {
  closeDropdown();
  emit('select', conversationId);
}

function handleFollowCurrent() {
  closeDropdown();
  emit('select', '');
}

function handleDelete(session: ConversationSessionSummary) {
  emit('delete', session);
}

function sessionDotClass(status: PredictionStatus): string {
  if (status === 'generating') return 'is-busy';
  if (status === 'ready') return 'is-ok';
  if (status === 'error') return 'is-err';
  return 'is-idle';
}

function onPointerDown(event: PointerEvent) {
  if (!isOpen.value) return;
  const target = event.target as Node | null;
  if (target && rootRef.value && !rootRef.value.contains(target)) {
    closeDropdown();
  }
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && isOpen.value) {
    event.stopPropagation();
    closeDropdown();
  }
}

onMounted(() => {
  document.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('keydown', onKeydown);
});

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onPointerDown);
  window.removeEventListener('keydown', onKeydown);
});
</script>

<style scoped>
.sb-root {
  position: relative;
  z-index: 35;
  flex-shrink: 0;
}

.sb-bar {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px;
  border-radius: var(--pp-radius-md);
  border: 1px solid var(--pp-hairline);
  background: var(--pp-card);
  box-shadow: var(--pp-card-shadow);
  min-width: 0;
}

.sb-select-btn {
  flex: 1;
  min-width: 0;
  height: 28px;
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 0 8px 0 9px;
  border-radius: var(--pp-radius-sm);
  border: 1px solid transparent;
  background: var(--pp-fill-subtle);
  color: var(--pp-text);
  font-size: 12px;
  font-weight: 500;
  text-align: left;
  cursor: pointer;
  transition:
    background-color var(--pp-dur-fast) var(--pp-ease-modern),
    border-color var(--pp-dur-fast) var(--pp-ease-modern),
    color var(--pp-dur-fast) var(--pp-ease-modern);
}

.sb-select-btn:hover,
.sb-select-btn.is-open {
  background: var(--pp-fill-hover);
  border-color: var(--pp-hairline-strong);
}

.sb-select-btn.is-unmatched {
  color: var(--pp-text-secondary);
}

.sb-current-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sb-meta-pill {
  padding: 1px 6px;
  border-radius: var(--pp-radius-pill);
  background: var(--pp-card);
  border: 1px solid var(--pp-hairline);
  color: var(--pp-text-secondary);
  font-size: 10.5px;
  font-weight: 500;
  white-space: nowrap;
  flex-shrink: 0;
}

.sb-total-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 17px;
  height: 17px;
  padding: 0 4px;
  border-radius: var(--pp-radius-pill);
  background: var(--pp-accent-soft);
  color: var(--pp-accent-text);
  font-size: 10px;
  font-weight: 600;
  flex-shrink: 0;
}

.sb-chevron {
  display: inline-flex;
  flex-shrink: 0;
  color: var(--pp-text-tertiary);
  transition: transform 190ms var(--pp-ease-modern);
}

.sb-select-btn.is-open .sb-chevron {
  transform: rotate(180deg);
}

.sb-action-btn {
  height: 28px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--pp-radius-sm);
  border: 1px solid transparent;
  background: transparent;
  color: var(--pp-text-secondary);
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  flex-shrink: 0;
  transition:
    background-color var(--pp-dur-fast) var(--pp-ease-modern),
    border-color var(--pp-dur-fast) var(--pp-ease-modern),
    color var(--pp-dur-fast) var(--pp-ease-modern);
}

.sb-action-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.sb-follow-btn {
  padding: 0 8px;
  border-color: color-mix(in srgb, var(--pp-accent) 34%, transparent);
  background: var(--pp-accent-soft);
  color: var(--pp-accent-text);
  white-space: nowrap;
}

.sb-follow-btn:hover:not(:disabled) {
  background: var(--pp-accent-soft-hover);
}

.sb-bar-del-btn {
  width: 28px;
  padding: 0;
}

.sb-bar-del-btn:hover:not(:disabled) {
  background: var(--pp-danger-bg);
  color: var(--pp-danger-text);
}

.sb-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex-shrink: 0;
  background: var(--pp-text-tertiary);
}

.sb-dot.is-ok {
  background: var(--pp-success-text);
}

.sb-dot.is-busy {
  background: var(--pp-accent);
}

@media (prefers-reduced-motion: no-preference) {
  .sb-dot.is-busy {
    animation: pp-pulse-dot 1.1s ease-in-out infinite;
  }
}

.sb-dot.is-err {
  background: var(--pp-danger-text);
}

/* Dropdown panel */
.sb-dropdown {
  position: absolute;
  top: calc(100% + 5px);
  left: 0;
  right: 0;
  z-index: 65;
  border-radius: var(--pp-radius-md);
  border: 1px solid var(--pp-hairline-strong);
  background: var(--pp-card);
  box-shadow: var(--pp-shadow-popover);
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.sb-drop-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 7px 8px 6px 10px;
  border-bottom: 1px solid var(--pp-hairline);
}

.sb-drop-title {
  font-size: 11px;
  font-weight: 600;
  color: var(--pp-text-secondary);
}

.sb-drop-close {
  width: 22px;
  height: 22px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: var(--pp-radius-xs);
  background: transparent;
  color: var(--pp-text-tertiary);
  cursor: pointer;
}

.sb-drop-close:hover {
  background: var(--pp-fill-hover);
  color: var(--pp-text);
}

.sb-search-outer {
  padding: 6px 8px 4px;
  border-bottom: 1px solid var(--pp-hairline);
}

.sb-search-wrap {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 27px;
  padding: 0 8px;
  border-radius: var(--pp-radius-sm);
  background: var(--pp-fill-subtle);
}

.sb-search-wrap:focus-within {
  background: var(--pp-fill-hover);
  box-shadow: var(--pp-focus-ring);
}

.sb-search-icon {
  color: var(--pp-text-tertiary);
  flex-shrink: 0;
}

.sb-search-input {
  flex: 1;
  min-width: 0;
  border: none;
  background: transparent;
  color: var(--pp-text);
  font-size: 11.5px;
  outline: none;
  padding: 0;
}

.sb-search-clear {
  width: 16px;
  height: 16px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--pp-text-tertiary);
  cursor: pointer;
}

.sb-search-clear:hover {
  background: var(--pp-fill-hover);
  color: var(--pp-text);
}

.sb-option-list {
  max-height: min(296px, 55vh);
  overflow-y: auto;
  padding: 4px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.sb-option-row {
  display: flex;
  align-items: stretch;
  gap: 2px;
  border-radius: var(--pp-radius-sm);
  border: 1px solid transparent;
  transition:
    background-color var(--pp-dur-fast) var(--pp-ease-modern),
    border-color var(--pp-dur-fast) var(--pp-ease-modern);
}

.sb-option-row:hover {
  background: var(--pp-fill-subtle);
}

.sb-option-row.is-active {
  background: var(--pp-accent-soft);
  border-color: color-mix(in srgb, var(--pp-accent) 26%, transparent);
}

.sb-option-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 6px 8px;
  border: none;
  background: transparent;
  color: var(--pp-text);
  text-align: left;
  cursor: pointer;
}

.sb-option-top {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.sb-option-title {
  flex: 1;
  min-width: 0;
  font-size: 12px;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sb-option-row.is-active .sb-option-title {
  font-weight: 600;
  color: var(--pp-accent-text);
}

.sb-host-tag {
  padding: 0 5px;
  border-radius: var(--pp-radius-pill);
  background: var(--pp-accent-soft);
  border: 1px solid color-mix(in srgb, var(--pp-accent) 28%, transparent);
  color: var(--pp-accent-text);
  font-size: 9.5px;
  font-weight: 600;
  line-height: 1.5;
  flex-shrink: 0;
}

.sb-option-count {
  padding: 0 5px;
  border-radius: var(--pp-radius-pill);
  background: var(--pp-fill-hover);
  color: var(--pp-text-secondary);
  font-size: 10px;
  line-height: 1.5;
  flex-shrink: 0;
}

.sb-option-check {
  color: var(--pp-accent-text);
  flex-shrink: 0;
}

.sb-option-sub {
  font-size: 11px;
  color: var(--pp-text-tertiary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding-left: 12px;
}

.sb-row-del-btn {
  width: 28px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: var(--pp-radius-sm);
  background: transparent;
  color: var(--pp-text-tertiary);
  cursor: pointer;
  flex-shrink: 0;
  transition:
    background-color var(--pp-dur-fast) var(--pp-ease-modern),
    color var(--pp-dur-fast) var(--pp-ease-modern);
}

.sb-row-del-btn:hover:not(:disabled) {
  background: var(--pp-danger-bg);
  color: var(--pp-danger-text);
}

.sb-row-del-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.sb-empty {
  padding: 14px 10px;
  text-align: center;
  font-size: 11.5px;
  color: var(--pp-text-tertiary);
}
</style>
