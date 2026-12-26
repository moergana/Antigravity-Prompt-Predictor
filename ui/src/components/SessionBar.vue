<template>
  <nav
    class="sb-bar"
    aria-label="切换对话会话"
    @scroll="hideHoverCard"
  >
    <button
      v-if="showFollowLatest"
      type="button"
      class="sb-pill sb-latest"
      title="恢复自动跟随最新触发的对话"
      @click="onSelect('')"
    >
      最新
    </button>

    <button
      v-for="session in sessions"
      :key="session.conversationId"
      type="button"
      class="sb-pill"
      :class="{ 'is-active': activeConversationId === session.conversationId }"
      :aria-current="activeConversationId === session.conversationId ? 'true' : undefined"
      @click="onSelect(session.conversationId)"
      @mouseenter="onPillEnter(session, $event)"
      @mouseleave="scheduleHideHoverCard"
      @focus="onPillEnter(session, $event)"
      @blur="scheduleHideHoverCard"
    >
      <span class="sb-dot" :class="sessionDotClass(session.status)" aria-hidden="true"></span>
      <span class="sb-title">{{ session.title }}</span>
      <span v-if="session.suggestionCount > 0" class="sb-count">
        {{ session.suggestionCount }}
      </span>
    </button>

    <Teleport to="body">
      <div
        v-if="hoveredSession"
        class="sb-hover-card"
        :class="{ 'is-open': hoverVisible, 'is-tracking': isTracking }"
        :style="hoverStyle"
        role="tooltip"
      >
        <div class="sb-hover-head">
          <div class="sb-hover-title">{{ hoveredSession.title }}</div>
          <span class="sb-hover-status" :class="sessionDotClass(hoveredSession.status)">
            <span class="sb-hover-status-dot" aria-hidden="true"></span>
            {{ statusLabel(hoveredSession) }}
          </span>
        </div>

        <div v-if="hoveredSession.recentContent" class="sb-hover-row">
          <span class="sb-hover-icon" aria-hidden="true">
            <AppIcon name="message" :size="12" />
          </span>
          <div class="sb-hover-body">
            <span class="sb-hover-label">最近对话</span>
            <p class="sb-hover-content">{{ hoveredSession.recentContent }}</p>
          </div>
        </div>

        <div v-if="hoveredSession.cwd" class="sb-hover-row">
          <span class="sb-hover-icon" aria-hidden="true">
            <AppIcon name="folder" :size="12" />
          </span>
          <div class="sb-hover-body">
            <span class="sb-hover-label">工作区目录</span>
            <p class="sb-hover-cwd">{{ hoveredSession.cwd }}</p>
          </div>
        </div>
      </div>
    </Teleport>
  </nav>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import type { ConversationSessionSummary, PredictionStatus } from '../../../src/shared/types.js';
import AppIcon from './AppIcon.vue';

defineProps<{
  sessions: ConversationSessionSummary[];
  activeConversationId?: string;
  showFollowLatest: boolean;
}>();

const emit = defineEmits<{
  (e: 'select', conversationId: string): void;
}>();

const hoveredSession = ref<ConversationSessionSummary | null>(null);
const hoverVisible = ref(false);
const isTracking = ref(false);
const anchorLeft = ref(10);
const anchorTop = ref(48);

let showTimer: number | null = null;
let hideTimer: number | null = null;
let unmountTimer: number | null = null;

const hoverStyle = computed(() => ({
  left: `${anchorLeft.value}px`,
  top: `${anchorTop.value}px`
}));

function clearTimers() {
  if (showTimer !== null) {
    window.clearTimeout(showTimer);
    showTimer = null;
  }
  if (hideTimer !== null) {
    window.clearTimeout(hideTimer);
    hideTimer = null;
  }
  if (unmountTimer !== null) {
    window.clearTimeout(unmountTimer);
    unmountTimer = null;
  }
}

function positionCardForElement(el: HTMLElement) {
  const rect = el.getBoundingClientRect();
  const cardWidth = Math.min(316, window.innerWidth - 20);
  const desiredLeft = rect.left + rect.width / 2 - cardWidth / 2;
  const clampedLeft = Math.max(10, Math.min(desiredLeft, window.innerWidth - cardWidth - 10));
  anchorLeft.value = Math.round(clampedLeft);
  anchorTop.value = Math.round(rect.bottom + 7);
}

function onPillEnter(session: ConversationSessionSummary, event: MouseEvent | FocusEvent) {
  const target = event.currentTarget as HTMLElement | null;
  if (!target) return;

  if (hideTimer !== null) {
    window.clearTimeout(hideTimer);
    hideTimer = null;
  }
  if (unmountTimer !== null) {
    window.clearTimeout(unmountTimer);
    unmountTimer = null;
  }

  const alreadyOpen = hoverVisible.value && hoveredSession.value !== null;
  isTracking.value = alreadyOpen;
  hoveredSession.value = session;
  positionCardForElement(target);

  if (alreadyOpen) return;

  if (showTimer !== null) window.clearTimeout(showTimer);
  showTimer = window.setTimeout(() => {
    hoverVisible.value = true;
    showTimer = null;
  }, 110);
}

function scheduleHideHoverCard() {
  if (showTimer !== null) {
    window.clearTimeout(showTimer);
    showTimer = null;
  }
  if (hideTimer !== null) window.clearTimeout(hideTimer);
  hideTimer = window.setTimeout(() => {
    hoverVisible.value = false;
    isTracking.value = false;
    hideTimer = null;
    unmountTimer = window.setTimeout(() => {
      if (!hoverVisible.value) {
        hoveredSession.value = null;
      }
      unmountTimer = null;
    }, 180);
  }, 85);
}

function hideHoverCard() {
  clearTimers();
  hoverVisible.value = false;
  isTracking.value = false;
  hoveredSession.value = null;
}

function onSelect(conversationId: string) {
  hideHoverCard();
  emit('select', conversationId);
}

function sessionDotClass(status: PredictionStatus): string {
  if (status === 'generating') return 'is-busy';
  if (status === 'ready') return 'is-ok';
  if (status === 'error') return 'is-err';
  return 'is-idle';
}

function statusLabel(session: ConversationSessionSummary): string {
  if (session.status === 'generating') return '预测中…';
  if (session.status === 'ready') return `已就绪 · ${session.suggestionCount} 条`;
  if (session.status === 'error') return '预测失败';
  return '待预测';
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && hoveredSession.value) {
    hideHoverCard();
  }
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown);
});

onBeforeUnmount(() => {
  clearTimers();
  window.removeEventListener('keydown', onKeydown);
});
</script>

<style scoped>
.sb-bar {
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 4px 6px;
  border-radius: var(--pp-radius-md);
  border: 1px solid var(--pp-hairline);
  background: var(--pp-card);
  box-shadow: var(--pp-card-shadow);
  overflow-x: auto;
  scroll-snap-type: x proximity;
  flex-shrink: 0;
  scrollbar-width: none;
}

.sb-bar::-webkit-scrollbar {
  display: none;
}

.sb-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 9px;
  border-radius: var(--pp-radius-pill);
  border: 1px solid transparent;
  background: var(--pp-fill-subtle);
  color: var(--pp-text-secondary);
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  max-width: 195px;
  flex-shrink: 0;
  scroll-snap-align: start;
  transition:
    background-color var(--pp-dur-fast) var(--pp-ease-modern),
    border-color var(--pp-dur-fast) var(--pp-ease-modern),
    color var(--pp-dur-fast) var(--pp-ease-modern),
    transform 130ms var(--pp-ease-modern);
}

.sb-pill:hover {
  background: var(--pp-fill-hover);
  color: var(--pp-text);
}

.sb-pill:active {
  transform: scale(0.96);
}

.sb-pill.is-active {
  background: var(--pp-accent-soft);
  border-color: color-mix(in srgb, var(--pp-accent) 28%, transparent);
  color: var(--pp-accent-text);
  font-weight: 600;
}

.sb-latest {
  border: 1px dashed color-mix(in srgb, var(--pp-accent) 42%, transparent);
  background: transparent;
  color: var(--pp-accent-text);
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

.sb-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sb-count {
  padding: 0 5px;
  border-radius: var(--pp-radius-pill);
  background: var(--pp-fill-hover);
  color: var(--pp-text-secondary);
  font-size: 10px;
  line-height: 1.45;
}

.sb-pill.is-active .sb-count {
  background: color-mix(in srgb, var(--pp-accent) 18%, transparent);
  color: var(--pp-accent-text);
}

@media (prefers-reduced-motion: reduce) {
  .sb-pill:active {
    transform: none;
  }
}
</style>

<!-- Teleported floating hover card (Usage Monitor style) -->
<style>
.sb-hover-card {
  position: fixed;
  z-index: 65;
  width: min(316px, calc(100vw - 20px));
  padding: 9px 11px;
  border-radius: var(--pp-radius-md);
  border: 1px solid var(--pp-hairline-strong);
  background: var(--pp-card);
  color: var(--pp-text);
  box-shadow: var(--pp-shadow-popover);
  display: flex;
  flex-direction: column;
  gap: 8px;
  pointer-events: none;
  opacity: 0;
  transform: translate3d(0, -5px, 0) scale(0.97);
  transform-origin: top center;
  will-change: opacity, transform;
  transition:
    opacity 160ms var(--pp-ease-modern),
    transform 190ms var(--pp-ease-modern);
}

.sb-hover-card.is-open {
  opacity: 1;
  transform: translate3d(0, 0, 0) scale(1);
}

.sb-hover-card.is-open.is-tracking {
  transition:
    opacity 160ms var(--pp-ease-modern),
    transform 190ms var(--pp-ease-modern),
    left 130ms var(--pp-ease-modern),
    top 130ms var(--pp-ease-modern);
}

.sb-hover-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}

.sb-hover-title {
  font-size: 12.5px;
  font-weight: 600;
  line-height: 1.38;
  color: var(--pp-text);
  word-break: break-word;
  flex: 1;
  min-width: 0;
}

.sb-hover-status {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1px 6px;
  border-radius: var(--pp-radius-pill);
  font-size: 10.5px;
  font-weight: 600;
  white-space: nowrap;
  flex-shrink: 0;
  background: var(--pp-fill-subtle);
  color: var(--pp-text-secondary);
}

.sb-hover-status.is-ok {
  background: var(--pp-success-bg);
  color: var(--pp-success-text);
}

.sb-hover-status.is-busy {
  background: var(--pp-accent-soft);
  color: var(--pp-accent-text);
}

.sb-hover-status.is-err {
  background: var(--pp-danger-bg);
  color: var(--pp-danger-text);
}

.sb-hover-status-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: currentColor;
}

.sb-hover-row {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  padding-top: 6px;
  border-top: 1px solid var(--pp-hairline);
}

.sb-hover-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  border-radius: var(--pp-radius-xs);
  background: var(--pp-fill-subtle);
  color: var(--pp-text-secondary);
  flex-shrink: 0;
  margin-top: 1px;
}

.sb-hover-body {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1;
}

.sb-hover-label {
  font-size: 10.5px;
  font-weight: 600;
  color: var(--pp-text-tertiary);
  line-height: 1.2;
}

.sb-hover-content {
  margin: 0;
  font-size: 11.5px;
  line-height: 1.44;
  color: var(--pp-text-secondary);
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
}

.sb-hover-cwd {
  margin: 0;
  font-family: var(--pp-font-mono);
  font-size: 10.5px;
  line-height: 1.4;
  color: var(--pp-text-secondary);
  word-break: break-all;
}

@media (prefers-reduced-motion: reduce) {
  .sb-hover-card,
  .sb-hover-card.is-open.is-tracking {
    transition: opacity 100ms ease-out;
    transform: none;
  }
}
</style>
