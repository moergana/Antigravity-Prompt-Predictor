<template>
  <section class="draft-box" :class="{ 'is-compact': compact }">
    <EditorSuggestMenu
      :open="suggestOpen"
      :type="suggestType"
      :query="suggestQuery"
      :loading="suggestLoading"
      :active-index="activeSuggestIndex"
      :workspace-cwd="workspaceCwd"
      :file-items="fileItems"
      :slash-items="slashItems"
      @hover-index="activeSuggestIndex = $event"
      @select-file="insertFileMention"
      @select-slash="insertSlashCommand"
    />

    <div class="draft-composer" :class="{ 'is-flashing': isFlashing }">
      <div class="draft-header">
        <div class="draft-title-group">
          <span class="draft-title">草稿审查</span>
          <Transition name="pp-fade-slide">
            <span v-if="modelValue.length > 0" class="draft-count">{{ modelValue.length }} 字</span>
          </Transition>
        </div>

        <div class="draft-secondary-actions">
          <button
            type="button"
            class="pp-btn pp-btn-ghost pp-btn-sm draft-util-btn"
            :class="{ 'is-copied': copied }"
            :disabled="!hasText"
            @click="copyDraft"
          >
            <span :key="copied ? 'check' : 'copy'" class="draft-util-icon" :class="{ 'is-pop': copied }">
              <AppIcon :name="copied ? 'check' : 'copy'" :size="12" />
            </span>
            <span>{{ copied ? '已复制' : '复制' }}</span>
          </button>

          <button
            v-if="canAttachContext"
            type="button"
            class="pp-btn pp-btn-ghost pp-btn-sm draft-util-btn"
            :disabled="!hasText"
            title="作为上下文胶囊挂载到原生输入框上方"
            @click="$emit('attach', modelValue)"
          >
            <AppIcon name="paperclip" :size="12" />
            <span class="draft-hide-narrow">附为上下文</span>
          </button>

          <button
            type="button"
            class="pp-btn pp-btn-ghost pp-btn-sm draft-util-btn"
            :disabled="!hasText"
            title="清空草稿"
            @click="clearDraft"
          >
            <AppIcon name="trash" :size="12" />
            <span v-if="!compact" class="draft-hide-narrow">清空</span>
          </button>
        </div>
      </div>

      <EditorContent v-if="editor" :editor="editor" class="draft-editor-host" />

      <Transition name="pp-collapse">
        <div v-if="hasCopyOnlyCommand" class="draft-cmd-notice">
          <span class="draft-cmd-notice-text">
            含客户端快捷命令，请点击「复制」后粘贴到原生输入框执行
          </span>
          <button type="button" class="draft-cmd-copy-btn" @click="copyDraft">
            {{ copied ? '已复制' : '一键复制' }}
          </button>
        </div>
      </Transition>

      <div class="draft-composer-bar">
        <div class="draft-left-slot">
          <ModelSwitcher
            :config="config"
            :agy-status="agyStatus"
            :busy="busy"
            @select-subscription-model="$emit('select-subscription-model', $event)"
            @switch-mode="$emit('switch-mode', $event)"
            @recheck-agy="$emit('recheck-agy')"
            @open-settings="$emit('open-settings')"
          />

          <div class="draft-insert-group">
            <button
              type="button"
              class="draft-insert-btn"
              title="输入 @ 引用当前工作区文件"
              aria-label="引用工作区文件"
              @mousedown.prevent
              @click="insertTriggerChar('@')"
            >
              <AppIcon name="at" :size="12" />
            </button>
            <button
              type="button"
              class="draft-insert-btn"
              title="输入 / 调用 Skill 或内置命令"
              aria-label="调用 Skill 或命令"
              @mousedown.prevent
              @click="insertTriggerChar('/')"
            >
              <AppIcon name="slash" :size="12" />
            </button>
          </div>
        </div>

        <div class="draft-send-group">
          <button
            type="button"
            class="draft-shortcut-btn"
            :disabled="busy"
            :title="shortcutToggleTooltip"
            @click="$emit('toggle-send-shortcut')"
          >
            {{ effectiveSendShortcut === 'enter' ? 'Enter' : 'Ctrl+↵' }}
          </button>
          <button
            type="button"
            class="pp-btn pp-btn-primary pp-btn-sm draft-send-btn"
            :disabled="!hasText || sending || !canSendMessage"
            :title="sendButtonTooltip"
            @click="$emit('send', modelValue)"
          >
            <span>{{ sending ? '发送中' : '确认发送' }}</span>
            <span class="draft-send-icon" :class="{ 'pp-spinning': sending }" aria-hidden="true">
              <AppIcon :name="sending ? 'refresh' : 'send'" :size="12" :stroke-width="1.8" />
            </span>
          </button>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { EditorContent, useEditor } from '@tiptap/vue-3';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import type {
  AgyEnvironmentStatus,
  ListSlashItemsPayload,
  PredictorMode,
  PublicPluginConfig,
  SearchFilesPayload,
  SendShortcut,
  SlashCommandItem,
  WorkspaceFileItem
} from '../../../src/shared/types.js';
import {
  detectActiveTrigger,
  FileMentionNode,
  SlashCommandNode,
  type ActiveEditorTrigger
} from '../editor/mentions.js';
import {
  docHasCopyOnlySlashCommand,
  markdownToTiptapDoc,
  tiptapDocToMarkdown
} from '../utils/draft-markdown.js';
import AppIcon from './AppIcon.vue';
import EditorSuggestMenu from './EditorSuggestMenu.vue';
import ModelSwitcher from './ModelSwitcher.vue';

const props = defineProps<{
  modelValue: string;
  sending: boolean;
  busy: boolean;
  compact?: boolean;
  sendShortcut: SendShortcut;
  canSendMessage: boolean;
  canAttachContext: boolean;
  config: PublicPluginConfig;
  agyStatus: AgyEnvironmentStatus;
  flashTick?: number;
  activeConversationId?: string;
  onSearchFiles: (query: string) => Promise<SearchFilesPayload>;
  onListSlashItems: (query?: string) => Promise<ListSlashItemsPayload>;
}>();

const emit = defineEmits<{
  (e: 'update:modelValue', value: string): void;
  (e: 'send', value: string): void;
  (e: 'attach', value: string): void;
  (e: 'copied'): void;
  (e: 'toggle-send-shortcut'): void;
  (e: 'select-subscription-model', modelId: string): void;
  (e: 'switch-mode', mode: PredictorMode): void;
  (e: 'recheck-agy'): void;
  (e: 'open-settings'): void;
}>();

const copied = ref(false);
const isFlashing = ref(false);
const hasCopyOnlyCommand = ref(false);

// Autocomplete menu state
const activeTrigger = ref<ActiveEditorTrigger | null>(null);
const dismissedTriggerKey = ref('');
const suggestLoading = ref(false);
const activeSuggestIndex = ref(0);
const workspaceCwd = ref('');
const fileItems = ref<WorkspaceFileItem[]>([]);
const slashItems = ref<SlashCommandItem[]>([]);
let allSlashCache: SlashCommandItem[] | null = null;
let allSlashCacheConv = '';

let copyTimer: number | null = null;
let flashTimer: number | null = null;
let searchDebounceTimer: number | null = null;
let searchSeq = 0;
let lastEmittedMarkdown = props.modelValue;

const hasText = computed(() => props.modelValue.trim().length > 0);
const effectiveSendShortcut = computed<SendShortcut>(() =>
  props.sendShortcut === 'enter' ? 'enter' : 'ctrl_enter'
);

const suggestOpen = computed(() => activeTrigger.value !== null);
const suggestType = computed<'file' | 'slash'>(() => activeTrigger.value?.type ?? 'file');
const suggestQuery = computed(() => activeTrigger.value?.query ?? '');
const currentSuggestCount = computed(() =>
  suggestType.value === 'file' ? fileItems.value.length : slashItems.value.length
);

const placeholderText = computed(() =>
  effectiveSendShortcut.value === 'enter'
    ? '点击候选填入，支持 @文件 /Skill 与列表；Enter 发送，Shift+Enter 换行…'
    : '点击候选填入，支持 @文件 /Skill 与列表；Ctrl+Enter 发送，Enter 换行…'
);

const sendButtonTooltip = computed(() => {
  if (!props.canSendMessage) {
    return '当前视图不支持直接发送，请使用复制';
  }
  return effectiveSendShortcut.value === 'enter'
    ? '快捷键 Enter 发送（Shift+Enter 换行）'
    : '快捷键 Ctrl+Enter 发送（Enter 换行）';
});

const shortcutToggleTooltip = computed(() =>
  effectiveSendShortcut.value === 'enter'
    ? '当前：Enter 发送（Shift+Enter 换行）— 点击切换为 Ctrl+Enter 发送'
    : '当前：Ctrl+Enter 发送（Enter 换行）— 点击切换为 Enter 发送'
);

function filterLocalSlashItems(items: SlashCommandItem[], query: string): SlashCommandItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return items;
  return items
    .map((item) => {
      const name = item.name.toLowerCase();
      const desc = item.description.toLowerCase();
      let score = -1;
      if (name === q) score = 2000;
      else if (name.startsWith(q)) score = 1500 - name.length;
      else if (name.includes(q)) score = 1100 - name.indexOf(q);
      else if (desc.includes(q)) score = 700;
      return { item, score };
    })
    .filter((x) => x.score >= 0)
    .sort((a, b) => (b.score !== a.score ? b.score - a.score : a.item.name.localeCompare(b.item.name)))
    .map((x) => x.item);
}

function closeSuggestMenu(rememberDismissal = false) {
  if (rememberDismissal && activeTrigger.value) {
    dismissedTriggerKey.value = `${activeTrigger.value.type}:${activeTrigger.value.from}`;
  }
  activeTrigger.value = null;
  activeSuggestIndex.value = 0;
  suggestLoading.value = false;
  if (searchDebounceTimer !== null) {
    window.clearTimeout(searchDebounceTimer);
    searchDebounceTimer = null;
  }
}

async function fetchSuggestionsForTrigger(trigger: ActiveEditorTrigger) {
  const seq = ++searchSeq;
  if (trigger.type === 'file') {
    suggestLoading.value = true;
    if (searchDebounceTimer !== null) window.clearTimeout(searchDebounceTimer);
    searchDebounceTimer = window.setTimeout(async () => {
      try {
        const res = await props.onSearchFiles(trigger.query);
        if (seq !== searchSeq) return;
        workspaceCwd.value = res.cwd || '';
        fileItems.value = Array.isArray(res.items) ? res.items : [];
        activeSuggestIndex.value = 0;
      } finally {
        if (seq === searchSeq) {
          suggestLoading.value = false;
        }
      }
    }, 65);
    return;
  }

  // Slash items: cache full list per active conversation for instant filtering
  const convKey = props.activeConversationId ?? '';
  if (allSlashCache && allSlashCacheConv === convKey) {
    slashItems.value = filterLocalSlashItems(allSlashCache, trigger.query);
    activeSuggestIndex.value = 0;
    suggestLoading.value = false;
    return;
  }

  suggestLoading.value = true;
  try {
    const res = await props.onListSlashItems('');
    if (seq !== searchSeq) return;
    allSlashCache = Array.isArray(res.items) ? res.items : [];
    allSlashCacheConv = convKey;
    slashItems.value = filterLocalSlashItems(allSlashCache, trigger.query);
    activeSuggestIndex.value = 0;
  } finally {
    if (seq === searchSeq) {
      suggestLoading.value = false;
    }
  }
}

function syncTriggerFromEditor(allowUnfocused = false) {
  const ed = editor.value;
  if (!ed || (!allowUnfocused && !ed.isFocused)) {
    closeSuggestMenu(false);
    return;
  }
  const detected = detectActiveTrigger(ed);
  if (!detected) {
    dismissedTriggerKey.value = '';
    closeSuggestMenu(false);
    return;
  }
  const key = `${detected.type}:${detected.from}`;
  if (dismissedTriggerKey.value === key) {
    activeTrigger.value = null;
    return;
  }

  const prev = activeTrigger.value;
  activeTrigger.value = detected;
  if (!prev || prev.type !== detected.type || prev.query !== detected.query) {
    void fetchSuggestionsForTrigger(detected);
  }
}

function insertFileMention(item: WorkspaceFileItem) {
  const ed = editor.value;
  const trigger = activeTrigger.value;
  if (!ed || !trigger) return;

  ed.chain()
    .focus()
    .deleteRange({ from: trigger.from, to: trigger.to })
    .insertContent([
      {
        type: 'fileMention',
        attrs: {
          label: item.name,
          relativePath: item.relativePath,
          fullPath: item.fullPath,
          kind: item.kind
        }
      },
      { type: 'text', text: ' ' }
    ])
    .run();

  dismissedTriggerKey.value = '';
  closeSuggestMenu(false);
}

function insertSlashCommand(item: SlashCommandItem) {
  const ed = editor.value;
  const trigger = activeTrigger.value;
  if (!ed || !trigger) return;

  ed.chain()
    .focus()
    .deleteRange({ from: trigger.from, to: trigger.to })
    .insertContent([
      {
        type: 'slashCommand',
        attrs: {
          name: item.name,
          kind: item.kind,
          requiresCopy: item.requiresCopy
        }
      },
      { type: 'text', text: ' ' }
    ])
    .run();

  dismissedTriggerKey.value = '';
  closeSuggestMenu(false);
}

function insertActiveSuggestion(): boolean {
  if (!suggestOpen.value || currentSuggestCount.value === 0) return false;
  const idx = Math.max(0, Math.min(activeSuggestIndex.value, currentSuggestCount.value - 1));
  if (suggestType.value === 'file') {
    const item = fileItems.value[idx];
    if (item) {
      insertFileMention(item);
      return true;
    }
  } else {
    const item = slashItems.value[idx];
    if (item) {
      insertSlashCommand(item);
      return true;
    }
  }
  return false;
}

function insertTriggerChar(char: '@' | '/') {
  const ed = editor.value;
  if (!ed) return;
  dismissedTriggerKey.value = '';
  ed.chain().focus('end').run();
  const { $from } = ed.state.selection;
  const before = $from.parent.textBetween(0, $from.parentOffset, undefined, ' ');
  const needsSpace = before.length > 0 && !/\s$/.test(before);
  ed.chain()
    .focus()
    .insertContent(needsSpace ? ` ${char}` : char)
    .run();
  syncTriggerFromEditor(true);
}

const editor = useEditor({
  content: markdownToTiptapDoc(props.modelValue),
  extensions: [
    StarterKit.configure({
      heading: false,
      horizontalRule: false,
      link: false,
      strike: false,
      underline: false,
      dropcursor: false,
      trailingNode: false
    }),
    Placeholder.configure({
      placeholder: () => placeholderText.value
    }),
    FileMentionNode,
    SlashCommandNode
  ],
  editorProps: {
    attributes: {
      class: 'draft-prosemirror',
      'aria-label': '草稿审查与编辑区'
    },
    handleKeyDown(view, event) {
      // Never intercept keystrokes during CJK IME composition
      if (event.isComposing || event.keyCode === 229 || view.composing) {
        return false;
      }

      // 1. Autocomplete popover keyboard navigation
      if (suggestOpen.value) {
        const count = currentSuggestCount.value;
        if (event.key === 'ArrowDown') {
          if (count > 0) {
            activeSuggestIndex.value = (activeSuggestIndex.value + 1) % count;
          }
          event.preventDefault();
          return true;
        }
        if (event.key === 'ArrowUp') {
          if (count > 0) {
            activeSuggestIndex.value = (activeSuggestIndex.value - 1 + count) % count;
          }
          event.preventDefault();
          return true;
        }
        if ((event.key === 'Enter' || event.key === 'Tab') && count > 0) {
          event.preventDefault();
          return insertActiveSuggestion();
        }
        if (event.key === 'Escape') {
          event.preventDefault();
          closeSuggestMenu(true);
          return true;
        }
      }

      // 2. List indentation via Tab / Shift+Tab
      if (event.key === 'Tab' && editor.value?.isActive('listItem')) {
        event.preventDefault();
        if (event.shiftKey) {
          return editor.value.commands.liftListItem('listItem');
        }
        return editor.value.commands.sinkListItem('listItem');
      }

      // 3. Send shortcuts (respecting Ctrl+Enter vs Enter preference)
      if (event.key === 'Enter') {
        const inCodeBlock = editor.value?.isActive('codeBlock') ?? false;

        if (effectiveSendShortcut.value === 'enter') {
          if (event.shiftKey) {
            // Let Shift+Enter add another list item when inside a list, or break line otherwise
            if (editor.value?.isActive('listItem')) {
              event.preventDefault();
              return editor.value.commands.splitListItem('listItem');
            }
            if (!inCodeBlock && editor.value) {
              event.preventDefault();
              return editor.value.commands.splitBlock();
            }
            return false;
          }
          if (!event.altKey && !event.ctrlKey && !event.metaKey && !inCodeBlock && hasText.value) {
            event.preventDefault();
            emit('send', props.modelValue);
            return true;
          }
          return false;
        }

        // Ctrl+Enter / Cmd+Enter sends immediately
        if ((event.ctrlKey || event.metaKey) && hasText.value) {
          event.preventDefault();
          emit('send', props.modelValue);
          return true;
        }
      }

      return false;
    }
  },
  onUpdate({ editor: ed }) {
    const json = ed.getJSON();
    const md = tiptapDocToMarkdown(json);
    hasCopyOnlyCommand.value = docHasCopyOnlySlashCommand(json);
    if (md !== lastEmittedMarkdown) {
      lastEmittedMarkdown = md;
      emit('update:modelValue', md);
    }
    syncTriggerFromEditor(true);
  },
  onSelectionUpdate() {
    syncTriggerFromEditor();
  },
  onBlur() {
    window.setTimeout(() => {
      if (!editor.value?.isFocused) {
        closeSuggestMenu(false);
      }
    }, 120);
  }
});

// Sync external modelValue updates (card selection, append, clear, session switch)
watch(
  () => props.modelValue,
  (nextVal) => {
    const ed = editor.value;
    if (!ed) return;
    if (nextVal === lastEmittedMarkdown) return;
    lastEmittedMarkdown = nextVal;
    const doc = markdownToTiptapDoc(nextVal);
    hasCopyOnlyCommand.value = docHasCopyOnlySlashCommand(doc);
    ed.commands.setContent(doc, { emitUpdate: false });
    closeSuggestMenu(false);
  }
);

// Refresh placeholder decoration when send shortcut toggles
watch(effectiveSendShortcut, () => {
  const ed = editor.value;
  if (!ed) return;
  ed.view.dispatch(ed.state.tr);
});

// Invalidate slash cache when active conversation switches (workspace skills may differ)
watch(
  () => props.activeConversationId,
  () => {
    allSlashCache = null;
    allSlashCacheConv = '';
  }
);

watch(
  () => props.flashTick,
  (tick) => {
    if (!tick) return;
    isFlashing.value = false;
    if (flashTimer !== null) window.clearTimeout(flashTimer);
    requestAnimationFrame(() => {
      isFlashing.value = true;
      flashTimer = window.setTimeout(() => {
        isFlashing.value = false;
      }, 460);
    });
  }
);

function clearDraft() {
  lastEmittedMarkdown = '';
  hasCopyOnlyCommand.value = false;
  editor.value?.commands.clearContent(false);
  closeSuggestMenu(false);
  emit('update:modelValue', '');
}

async function copyDraft() {
  const text = props.modelValue.trim();
  if (!text) return;

  let ok = false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      ok = true;
    }
  } catch {
    ok = false;
  }

  // Fallback for sandboxed iframes where navigator.clipboard may be restricted
  if (!ok) {
    try {
      const temp = document.createElement('textarea');
      temp.value = text;
      temp.setAttribute('readonly', '');
      temp.style.cssText = 'position:fixed;top:-9999px;left:-9999px;opacity:0;';
      document.body.appendChild(temp);
      temp.select();
      ok = document.execCommand('copy');
      temp.remove();
    } catch {
      ok = false;
    }
  }

  if (ok) {
    copied.value = true;
    emit('copied');
    if (copyTimer !== null) window.clearTimeout(copyTimer);
    copyTimer = window.setTimeout(() => {
      copied.value = false;
    }, 1800);
  }
}

function focusEditor() {
  editor.value?.commands.focus('end');
}

onBeforeUnmount(() => {
  if (copyTimer !== null) window.clearTimeout(copyTimer);
  if (flashTimer !== null) window.clearTimeout(flashTimer);
  if (searchDebounceTimer !== null) window.clearTimeout(searchDebounceTimer);
  editor.value?.destroy();
});

defineExpose({ focusEditor });
</script>

<style scoped>
.draft-box {
  position: relative;
  flex-shrink: 0;
}

.draft-composer {
  display: flex;
  flex-direction: column;
  border-radius: var(--pp-radius-lg);
  border: 1px solid var(--pp-hairline);
  background: var(--pp-card);
  box-shadow: var(--pp-card-shadow);
  transition:
    border-color var(--pp-dur-fast) var(--pp-ease-modern),
    box-shadow var(--pp-dur-fast) var(--pp-ease-modern);
}

.draft-composer:focus-within {
  border-color: var(--pp-accent-ring);
  box-shadow: var(--pp-focus-ring);
}

@media (prefers-reduced-motion: no-preference) {
  .draft-composer.is-flashing {
    animation: pp-draft-flash 460ms var(--pp-ease-modern);
  }
}

.draft-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 6px 8px 4px 10px;
  border-bottom: 1px solid var(--pp-hairline);
}

.draft-title-group {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.draft-title {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--pp-text-secondary);
}

.draft-count {
  padding: 0 6px;
  border-radius: var(--pp-radius-pill);
  background: var(--pp-fill-subtle);
  color: var(--pp-text-tertiary);
  font-size: 10.5px;
  font-weight: 500;
  line-height: 1.55;
}

.draft-secondary-actions {
  display: flex;
  align-items: center;
  gap: 2px;
}

.draft-util-btn {
  min-height: 22px;
  padding: 1px 6px;
  font-size: 11px;
}

.draft-util-btn.is-copied {
  color: var(--pp-success-text);
  background: var(--pp-success-bg);
}

.draft-util-icon {
  display: inline-flex;
}

@media (prefers-reduced-motion: no-preference) {
  .draft-util-icon.is-pop {
    animation: pp-pop-in 240ms var(--pp-ease-modern);
  }
}

.draft-editor-host {
  width: 100%;
  min-height: 68px;
  max-height: 210px;
  overflow-y: auto;
  padding: 8px 10px 7px;
  cursor: text;
}

.draft-editor-host :deep(.draft-prosemirror) {
  outline: none;
  min-height: 52px;
  font-size: 12.8px;
  line-height: 1.52;
  color: var(--pp-text);
  word-break: break-word;
}

.draft-editor-host :deep(.draft-prosemirror:focus-visible) {
  box-shadow: none;
}

.draft-editor-host :deep(p) {
  margin: 0;
}

.draft-editor-host :deep(p + p),
.draft-editor-host :deep(p + ul),
.draft-editor-host :deep(p + ol),
.draft-editor-host :deep(ul + p),
.draft-editor-host :deep(ol + p),
.draft-editor-host :deep(blockquote + p),
.draft-editor-host :deep(pre + p) {
  margin-top: 4px;
}

.draft-editor-host :deep(ol),
.draft-editor-host :deep(ul) {
  margin: 2px 0;
  padding-left: 1.45em;
}

.draft-editor-host :deep(ol) {
  list-style-type: decimal;
}

.draft-editor-host :deep(ul) {
  list-style-type: disc;
}

.draft-editor-host :deep(li) {
  margin: 1px 0;
}

.draft-editor-host :deep(li::marker) {
  color: var(--pp-text-secondary);
  font-weight: 600;
  font-size: 11.5px;
}

.draft-editor-host :deep(strong) {
  font-weight: 700;
}

.draft-editor-host :deep(em) {
  font-style: italic;
}

.draft-editor-host :deep(code) {
  padding: 1px 4px;
  border-radius: 4px;
  background: var(--pp-fill-hover);
  font-family: var(--pp-font-mono);
  font-size: 11.5px;
}

.draft-editor-host :deep(pre) {
  margin: 4px 0;
  padding: 7px 9px;
  border-radius: var(--pp-radius-sm);
  background: var(--pp-fill-subtle);
  border: 1px solid var(--pp-hairline);
  overflow-x: auto;
}

.draft-editor-host :deep(pre code) {
  padding: 0;
  background: transparent;
  font-size: 11.5px;
  line-height: 1.45;
}

.draft-editor-host :deep(blockquote) {
  margin: 4px 0;
  padding: 2px 0 2px 9px;
  border-left: 2.5px solid var(--pp-accent);
  color: var(--pp-text-secondary);
}

/* Placeholder rendered by @tiptap/extension-placeholder */
.draft-editor-host :deep(p.is-editor-empty:first-child::before) {
  content: attr(data-placeholder);
  float: left;
  color: var(--pp-text-tertiary);
  pointer-events: none;
  height: 0;
  font-size: 12.2px;
}

/* Inline atomic chips for @file and /command */
.draft-editor-host :deep(.pp-chip) {
  display: inline-flex;
  align-items: center;
  padding: 0 6px;
  margin: 0 1px;
  border-radius: var(--pp-radius-xs);
  font-family: var(--pp-font-mono);
  font-size: 11.5px;
  font-weight: 600;
  line-height: 1.55;
  vertical-align: baseline;
  user-select: all;
  transition: background-color var(--pp-dur-instant) var(--pp-ease-fast);
}

.draft-editor-host :deep(.pp-chip-file) {
  background: var(--pp-accent-soft);
  color: var(--pp-accent-text);
  border: 1px solid color-mix(in srgb, var(--pp-accent) 26%, transparent);
}

.draft-editor-host :deep(.pp-chip-slash) {
  background: color-mix(in srgb, #8b5cf6 15%, transparent);
  color: var(--pp-accent-text);
  border: 1px solid color-mix(in srgb, #8b5cf6 30%, transparent);
}

.draft-editor-host :deep(.pp-chip-slash.is-copy-only) {
  background: var(--pp-warn-bg);
  color: var(--pp-warn-text);
  border-color: color-mix(in srgb, var(--pp-warn-border) 75%, transparent);
}

.draft-editor-host :deep(.ProseMirror-selectednode.pp-chip) {
  box-shadow: var(--pp-focus-ring);
}

/* Client command copy hint strip */
.draft-cmd-notice {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 5px 9px;
  border-top: 1px solid color-mix(in srgb, var(--pp-warn-border) 55%, transparent);
  background: color-mix(in srgb, var(--pp-warn-bg) 78%, var(--pp-card));
  color: var(--pp-warn-text);
  font-size: 11px;
}

.draft-cmd-notice-text {
  line-height: 1.35;
  min-width: 0;
}

.draft-cmd-copy-btn {
  padding: 2px 7px;
  border-radius: var(--pp-radius-xs);
  border: 1px solid color-mix(in srgb, var(--pp-warn-border) 80%, transparent);
  background: var(--pp-card);
  color: var(--pp-warn-text);
  font-size: 10.5px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
  transition: opacity var(--pp-dur-instant) var(--pp-ease-fast);
}

.draft-cmd-copy-btn:hover {
  opacity: 0.85;
}

.draft-composer-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 5px 7px 6px;
  border-top: 1px solid var(--pp-hairline);
}

.draft-left-slot {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 4px;
}

.draft-insert-group {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}

.draft-insert-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border-radius: var(--pp-radius-sm);
  border: 1px solid transparent;
  background: transparent;
  color: var(--pp-text-secondary);
  cursor: pointer;
  transition:
    background-color var(--pp-dur-fast) var(--pp-ease-modern),
    color var(--pp-dur-fast) var(--pp-ease-modern),
    transform 130ms var(--pp-ease-modern);
}

.draft-insert-btn:hover {
  background: var(--pp-fill-hover);
  color: var(--pp-accent-text);
}

.draft-insert-btn:active {
  transform: scale(0.93);
}

.draft-send-group {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
}

.draft-shortcut-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 25px;
  padding: 0 7px;
  border-radius: var(--pp-radius-sm);
  border: 1px solid transparent;
  background: var(--pp-fill-subtle);
  color: var(--pp-text-secondary);
  font-family: var(--pp-font-mono);
  font-size: 10.5px;
  font-weight: 500;
  line-height: 1;
  cursor: pointer;
  white-space: nowrap;
  transition:
    background-color var(--pp-dur-fast) var(--pp-ease-modern),
    color var(--pp-dur-fast) var(--pp-ease-modern),
    transform 130ms var(--pp-ease-modern);
}

.draft-shortcut-btn:hover:not(:disabled) {
  background: var(--pp-fill-hover);
  color: var(--pp-text);
}

.draft-shortcut-btn:active:not(:disabled) {
  transform: scale(0.95);
}

.draft-shortcut-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.draft-send-btn {
  flex-shrink: 0;
  min-height: 25px;
  padding: 3px 10px;
  gap: 5px;
}

.draft-send-icon {
  display: inline-flex;
  transition: transform 170ms var(--pp-ease-modern);
}

.draft-send-btn:hover:not(:disabled) .draft-send-icon:not(.pp-spinning) {
  transform: translate3d(2px, 0, 0);
}

/* Compact density */
.draft-box.is-compact .draft-header {
  padding: 4px 7px 3px 9px;
}

.draft-box.is-compact .draft-editor-host {
  min-height: 46px;
  padding: 6px 9px 5px;
}

.draft-box.is-compact .draft-editor-host :deep(.draft-prosemirror) {
  min-height: 34px;
  font-size: 12.2px;
}

.draft-box.is-compact .draft-composer-bar {
  padding: 4px 6px 5px;
}

@media (max-width: 330px) {
  .draft-hide-narrow {
    display: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .draft-shortcut-btn:active:not(:disabled),
  .draft-insert-btn:active,
  .draft-send-btn:hover:not(:disabled) .draft-send-icon:not(.pp-spinning) {
    transform: none;
  }
}
</style>
