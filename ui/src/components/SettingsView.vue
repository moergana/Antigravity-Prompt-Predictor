<template>
  <section class="settings-panel">
    <!-- Mode selector card -->
    <div class="settings-block">
      <div class="block-head">
        <span class="block-title">
          <AppIcon name="layers" :size="13" class="block-icon" />
          模型调用方式
        </span>
      </div>
      <div class="mode-grid">
        <label
          v-for="opt in MODE_OPTIONS"
          :key="opt.value"
          class="mode-card"
          :class="{ 'is-active': form.mode === opt.value }"
        >
          <input v-model="form.mode" type="radio" :value="opt.value" class="mode-radio-native" />
          <span class="mode-radio-visual" aria-hidden="true">
            <span class="mode-radio-dot"></span>
          </span>
          <div class="mode-card-body">
            <div class="mode-card-title">
              <span>{{ opt.title }}</span>
              <span v-if="opt.badge" class="pp-badge">{{ opt.badge }}</span>
            </div>
            <div class="mode-card-desc">{{ opt.desc }}</div>
          </div>
        </label>
      </div>
    </div>

    <!-- Mode-specific configuration with smooth swap transition -->
    <Transition name="pp-fade-slide" mode="out-in">
      <!-- Subscription (agy CLI) -->
      <div v-if="form.mode === 'subscription'" key="subscription" class="settings-block">
        <div class="block-head">
          <span class="block-title">
            <AppIcon name="terminal" :size="13" class="block-icon" />
            订阅账号模型（agy CLI）
          </span>
          <button type="button" class="pp-btn pp-btn-sm" :disabled="busy" @click="$emit('recheck-agy')">
            <span :class="{ 'pp-spinning': busy }">
              <AppIcon name="refresh" :size="12" />
            </span>
            刷新列表
          </button>
        </div>

        <div
          class="status-pill"
          :class="
            agyStatus.authenticated && agyStatus.models.length > 0
              ? 'is-ok'
              : agyStatus.checkedAt
                ? 'is-err'
                : 'is-warn'
          "
        >
          <span class="status-dot" aria-hidden="true"></span>
          <span>{{ agyStatus.message }}</span>
        </div>

        <div class="field">
          <span class="field-label">选择订阅可用模型</span>
          <select
            v-if="agyStatus.models.length > 0"
            v-model="form.subscriptionModel"
            class="pp-select"
          >
            <option v-for="(m, idx) in agyStatus.models" :key="m.id" :value="m.id">
              {{ m.label }} ({{ m.id }}){{ idx === 0 ? ' · 默认首选' : '' }}
            </option>
          </select>
          <div v-else-if="!agyStatus.checkedAt" class="model-state-box">
            正在获取本机订阅可用模型列表…
          </div>
          <div v-else class="model-state-box is-error" role="alert">
            <div>
              <strong>错误：未能获取到可用模型列表</strong>
            </div>
            <div class="model-state-detail">{{ agyStatus.message }}</div>
            <div class="model-state-actions">
              <button
                type="button"
                class="pp-btn pp-btn-sm"
                :disabled="busy"
                @click="$emit('recheck-agy')"
              >
                重新获取模型列表
              </button>
            </div>
          </div>
          <span class="field-help">
            默认自动选用获取到的模型列表第一位；也可随时在草稿框底部快捷切换。
          </span>
        </div>
      </div>

      <!-- Custom External API -->
      <div v-else-if="form.mode === 'custom_api'" key="custom_api" class="settings-block">
        <div class="block-head">
          <span class="block-title">
            <AppIcon name="key" :size="13" class="block-icon" />
            自定义外部 API
          </span>
        </div>

        <div class="preset-row">
          <button
            v-for="preset in API_PRESETS"
            :key="preset.name"
            type="button"
            class="preset-chip"
            :class="{ 'is-active': isPresetActive(preset) }"
            @click="applyPreset(preset)"
          >
            {{ preset.name }}
          </button>
        </div>

        <label class="field">
          <span class="field-label">接口协议</span>
          <select v-model="form.apiProtocol" class="pp-select">
            <option value="gemini">Google Gemini 原生 REST API</option>
            <option value="openai_compatible">OpenAI 兼容接口（OpenAI / DeepSeek / OpenRouter / Ollama 等）</option>
            <option value="anthropic">Anthropic Messages API</option>
          </select>
        </label>

        <label class="field">
          <span class="field-label">Base URL</span>
          <input
            v-model="form.apiBaseUrl"
            class="pp-input"
            placeholder="https://generativelanguage.googleapis.com/v1beta"
          />
        </label>

        <label class="field">
          <span class="field-label">Model ID</span>
          <input
            v-model="form.apiModel"
            class="pp-input"
            placeholder="例如：gemini-2.5-flash / gpt-4o-mini / deepseek-chat"
          />
        </label>

        <div class="field">
          <div class="field-label-row">
            <span class="field-label">API Key</span>
            <span v-if="config.customApi.hasApiKey && !form.clearApiKey" class="saved-key-tag">
              已保存：{{ config.customApi.apiKeyMasked }}
            </span>
          </div>
          <div class="key-input-row">
            <div class="key-input-wrap">
              <input
                v-model="form.apiKeyInput"
                :type="showApiKey ? 'text' : 'password'"
                class="pp-input key-input"
                autocomplete="off"
                :placeholder="
                  config.customApi.hasApiKey
                    ? '留空保留已保存密钥，或输入新密钥覆盖'
                    : '本地 Ollama 可留空'
                "
              />
              <button
                type="button"
                class="key-eye-btn"
                :title="showApiKey ? '隐藏密钥' : '显示密钥'"
                :aria-label="showApiKey ? '隐藏密钥' : '显示密钥'"
                @click="showApiKey = !showApiKey"
              >
                <AppIcon :name="showApiKey ? 'eye-off' : 'eye'" :size="13" />
              </button>
            </div>
            <button
              v-if="config.customApi.hasApiKey"
              type="button"
              class="pp-btn pp-btn-sm"
              @click="clearExistingKey"
            >
              清除
            </button>
          </div>
        </div>
      </div>
    </Transition>

    <!-- Side Panel Layout & Interaction -->
    <div class="settings-block">
      <div class="block-head">
        <span class="block-title">
          <AppIcon name="keyboard" :size="13" class="block-icon" />
          界面与发送交互
        </span>
      </div>

      <ToggleSwitch
        v-model="form.panelCompact"
        label="侧边栏默认使用精简布局"
        description="压缩卡片间距与草稿区高度，更适合窄屏停靠；也可在顶栏一键切换。"
      />

      <div class="settings-divider"></div>

      <div class="field">
        <span class="field-label">草稿区发送快捷键</span>
        <SegmentedControl
          v-model="form.sendShortcut"
          :options="SHORTCUT_OPTIONS"
          aria-label="草稿编辑区发送快捷键"
        />
        <span class="field-help">
          {{
            form.sendShortcut === 'enter'
              ? '按 Enter 直接发送，Shift + Enter 换行（中文输入法选词期间不会误发）。'
              : '按 Ctrl + Enter 发送，Enter 换行（防误触推荐）。'
          }}
        </span>
      </div>
    </div>

    <!-- General Preferences -->
    <div class="settings-block">
      <div class="block-head">
        <span class="block-title">
          <AppIcon name="sliders" :size="13" class="block-icon" />
          通用预测设置
        </span>
      </div>

      <ToggleSwitch
        v-model="form.autoTrigger"
        label="每轮回复结束后自动触发预测"
        description="关闭后仅在点击顶栏「预测」按钮时手动生成候选提示词。"
      />

      <div class="settings-divider"></div>

      <div class="field">
        <span class="field-label">候选条数</span>
        <SegmentedControl
          v-model="form.suggestionCount"
          :options="SUGGESTION_COUNT_OPTIONS"
          aria-label="候选条数"
        />
      </div>

      <div class="field">
        <span class="field-label">读取最近对话轮数</span>
        <SegmentedControl
          v-model="form.contextTurns"
          :options="CONTEXT_TURNS_OPTIONS"
          aria-label="读取最近对话轮数"
        />
      </div>

      <div class="field">
        <span class="field-label">预测输出语言</span>
        <SegmentedControl
          v-model="form.language"
          :options="LANGUAGE_OPTIONS"
          aria-label="预测输出语言"
        />
      </div>

      <label class="field">
        <span class="field-label">自定义预测提示词（可选，留空使用内置模板）</span>
        <textarea
          v-model="form.customSystemPrompt"
          class="pp-textarea"
          rows="3"
          placeholder="留空则使用默认的高质量提示词预测模板…"
        ></textarea>
      </label>
    </div>

    <Transition name="pp-collapse">
      <div v-if="testResult" class="status-pill" :class="testResult.ok ? 'is-ok' : 'is-err'">
        <span class="status-dot" aria-hidden="true"></span>
        <span>{{ testResult.message }}</span>
      </div>
    </Transition>

    <div class="settings-footer">
      <button type="button" class="pp-btn" :disabled="busy" @click="runTest">
        <span :class="{ 'pp-spinning': testing }">
          <AppIcon :name="testing ? 'refresh' : 'bolt'" :size="12" />
        </span>
        {{ testing ? '测试中…' : '测试连接' }}
      </button>
      <div class="settings-footer-right">
        <button type="button" class="pp-btn pp-btn-ghost" @click="$emit('close')">返回</button>
        <button type="button" class="pp-btn pp-btn-primary" :disabled="busy" @click="save">
          <AppIcon name="check" :size="12" :stroke-width="2" />
          保存设置
        </button>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { reactive, ref, watch } from 'vue';
import type {
  AgyEnvironmentStatus,
  ConfigUpdatePatch,
  CustomApiProtocol,
  OutputLanguage,
  PredictorMode,
  PublicPluginConfig,
  SendShortcut
} from '../../../src/shared/types.js';
import AppIcon from './AppIcon.vue';
import SegmentedControl, { type SegmentedOption } from './SegmentedControl.vue';
import ToggleSwitch from './ToggleSwitch.vue';

interface ApiPreset {
  name: string;
  protocol: CustomApiProtocol;
  baseUrl: string;
  model: string;
}

const MODE_OPTIONS: Array<{
  value: PredictorMode;
  title: string;
  desc: string;
  badge?: string;
}> = [
  {
    value: 'subscription',
    title: '订阅账号模型（agy CLI）',
    desc: '后台常驻预热调用当前订阅可用的模型，零对话污染，免配外部 API Key。',
    badge: '默认推荐'
  },
  {
    value: 'builtin_panel',
    title: '主对话生成 → 侧边栏草稿箱',
    desc: '零外部依赖、免装 CLI，由当前主对话 Agent 推送候选至本面板，审查修改后再发送。'
  },
  {
    value: 'builtin_ask_question',
    title: '主对话生成 → 原生选择卡片',
    desc: '由当前主对话弹出 Antigravity 原生 ask_question 选择卡片（App/CLI/IDE 通用，点选即提交）。'
  },
  {
    value: 'custom_api',
    title: '自定义外部 API',
    desc: '接入你自己的 Gemini、OpenAI、DeepSeek、Anthropic 或本地 Ollama 模型。'
  }
];

const API_PRESETS: ApiPreset[] = [
  {
    name: 'Gemini',
    protocol: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-2.5-flash'
  },
  {
    name: 'OpenAI',
    protocol: 'openai_compatible',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini'
  },
  {
    name: 'DeepSeek',
    protocol: 'openai_compatible',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat'
  },
  {
    name: 'Anthropic',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    model: 'claude-3-5-haiku-latest'
  },
  {
    name: 'Ollama 本地',
    protocol: 'openai_compatible',
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: 'qwen2.5:7b'
  }
];

const SHORTCUT_OPTIONS: Array<SegmentedOption<SendShortcut>> = [
  { value: 'ctrl_enter', label: 'Ctrl + Enter 发送' },
  { value: 'enter', label: 'Enter 直接发送' }
];

const SUGGESTION_COUNT_OPTIONS: Array<SegmentedOption<number>> = [
  { value: 1, label: '1 条' },
  { value: 2, label: '2 条' },
  { value: 3, label: '3 条' },
  { value: 4, label: '4 条' }
];

const CONTEXT_TURNS_OPTIONS: Array<SegmentedOption<number>> = [
  { value: 1, label: '1 轮' },
  { value: 2, label: '2 轮' },
  { value: 3, label: '3 轮' },
  { value: 4, label: '4 轮' },
  { value: 5, label: '5 轮' }
];

const LANGUAGE_OPTIONS: Array<SegmentedOption<OutputLanguage>> = [
  { value: 'auto', label: '自动跟随' },
  { value: 'zh', label: '简体中文' },
  { value: 'en', label: 'English' }
];

const props = defineProps<{
  config: PublicPluginConfig;
  agyStatus: AgyEnvironmentStatus;
  busy: boolean;
  onSave: (patch: ConfigUpdatePatch) => Promise<boolean>;
  onTest: () => Promise<{ ok: boolean; message: string }>;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'recheck-agy'): void;
}>();

const testResult = ref<{ ok: boolean; message: string } | null>(null);
const testing = ref(false);
const showApiKey = ref(false);

function resolveInitialSubscriptionModel(): string {
  const configured = props.config.subscription.model.trim();
  const models = props.agyStatus.models;
  if (models.length === 0) {
    return configured;
  }
  if (configured && models.some((m) => m.id === configured)) {
    return configured;
  }
  return models[0].id;
}

const form = reactive({
  mode: props.config.mode as PredictorMode,
  autoTrigger: props.config.autoTrigger,
  panelCompact: Boolean(props.config.panelCompact),
  sendShortcut: (props.config.sendShortcut === 'enter' ? 'enter' : 'ctrl_enter') as SendShortcut,
  suggestionCount: props.config.suggestionCount,
  contextTurns: props.config.contextTurns,
  language: props.config.language as OutputLanguage,
  customSystemPrompt: props.config.customSystemPrompt,
  subscriptionModel: resolveInitialSubscriptionModel(),
  apiProtocol: props.config.customApi.protocol as CustomApiProtocol,
  apiBaseUrl: props.config.customApi.baseUrl,
  apiModel: props.config.customApi.model,
  apiKeyInput: '',
  clearApiKey: false
});

// Only fill or repair subscriptionModel when the model list refreshes and the current
// value is unset or no longer present; never overwrite unsaved edits from background polling.
watch(
  () => props.agyStatus.models,
  (models) => {
    if (models.length === 0) return;
    if (!form.subscriptionModel || !models.some((m) => m.id === form.subscriptionModel)) {
      form.subscriptionModel = models[0].id;
    }
  }
);

watch(
  () => form.mode,
  (mode) => {
    if (mode === 'subscription' && !props.agyStatus.checkedAt) {
      emit('recheck-agy');
    }
  }
);

function isPresetActive(preset: ApiPreset): boolean {
  return (
    form.apiProtocol === preset.protocol &&
    form.apiBaseUrl.trim().replace(/\/+$/, '') === preset.baseUrl.replace(/\/+$/, '')
  );
}

function applyPreset(preset: ApiPreset) {
  form.apiProtocol = preset.protocol;
  form.apiBaseUrl = preset.baseUrl;
  form.apiModel = preset.model;
  testResult.value = null;
}

function clearExistingKey() {
  form.apiKeyInput = '';
  form.clearApiKey = true;
}

function buildPatch(): ConfigUpdatePatch {
  return {
    mode: form.mode,
    autoTrigger: form.autoTrigger,
    panelCompact: form.panelCompact,
    sendShortcut: form.sendShortcut,
    suggestionCount: form.suggestionCount,
    contextTurns: form.contextTurns,
    language: form.language,
    customSystemPrompt: form.customSystemPrompt,
    subscription: {
      model: form.subscriptionModel.trim()
    },
    customApi: {
      protocol: form.apiProtocol,
      baseUrl: form.apiBaseUrl.trim(),
      model: form.apiModel.trim(),
      ...(form.apiKeyInput.trim() ? { apiKey: form.apiKeyInput.trim() } : {}),
      ...(form.clearApiKey ? { clearApiKey: true } : {})
    }
  };
}

async function save() {
  const ok = await props.onSave(buildPatch());
  if (ok) {
    form.apiKeyInput = '';
    form.clearApiKey = false;
    emit('close');
  }
}

async function runTest() {
  testResult.value = null;
  testing.value = true;
  try {
    const saved = await props.onSave(buildPatch());
    if (!saved) return;
    form.apiKeyInput = '';
    form.clearApiKey = false;
    testResult.value = await props.onTest();
  } finally {
    testing.value = false;
  }
}
</script>

<style scoped>
.settings-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-bottom: 10px;
}

.settings-block {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 11px 12px;
  border-radius: var(--pp-radius-md);
  border: 1px solid var(--pp-hairline);
  background: var(--pp-card);
  box-shadow: var(--pp-card-shadow);
}

.block-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.block-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--pp-text);
}

.block-icon {
  color: var(--pp-accent-text);
}

.settings-divider {
  height: 1px;
  background: var(--pp-hairline);
  margin: 0;
}

/* Mode radio cards */
.mode-grid {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.mode-card {
  position: relative;
  display: flex;
  align-items: flex-start;
  gap: 9px;
  padding: 9px 10px;
  border-radius: var(--pp-radius-sm);
  border: 1px solid transparent;
  background: var(--pp-fill-subtle);
  cursor: pointer;
  transition:
    background-color var(--pp-dur-fast) var(--pp-ease-modern),
    border-color var(--pp-dur-fast) var(--pp-ease-modern),
    transform 130ms var(--pp-ease-modern);
}

.mode-card:hover {
  background: var(--pp-fill-hover);
}

.mode-card:active {
  transform: scale(0.99);
}

.mode-card.is-active {
  background: var(--pp-accent-soft);
  border-color: color-mix(in srgb, var(--pp-accent) 34%, transparent);
}

.mode-card:has(.mode-radio-native:focus-visible) {
  box-shadow: var(--pp-focus-ring);
}

.mode-radio-native {
  position: absolute;
  opacity: 0;
  width: 1px;
  height: 1px;
  margin: 0;
  pointer-events: none;
}

.mode-radio-visual {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 15px;
  height: 15px;
  margin-top: 2px;
  border-radius: 50%;
  border: 1.5px solid var(--pp-hairline-strong);
  background: var(--pp-card);
  flex-shrink: 0;
  transition:
    border-color var(--pp-dur-fast) var(--pp-ease-modern),
    background-color var(--pp-dur-fast) var(--pp-ease-modern);
}

.mode-card.is-active .mode-radio-visual {
  border-color: var(--pp-accent);
}

.mode-radio-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--pp-accent);
  transform: scale(0);
  opacity: 0;
  transition:
    transform 200ms var(--pp-ease-modern),
    opacity 150ms var(--pp-ease-modern);
}

.mode-card.is-active .mode-radio-dot {
  transform: scale(1);
  opacity: 1;
}

.mode-card-body {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.mode-card-title {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--pp-text);
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.mode-card-desc {
  font-size: 11.5px;
  line-height: 1.45;
  color: var(--pp-text-secondary);
}

/* API Preset chips */
.preset-row {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.preset-chip {
  height: 24px;
  padding: 0 9px;
  border-radius: var(--pp-radius-pill);
  border: 1px solid transparent;
  background: var(--pp-fill-subtle);
  color: var(--pp-text-secondary);
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  transition:
    background-color var(--pp-dur-fast) var(--pp-ease-modern),
    color var(--pp-dur-fast) var(--pp-ease-modern),
    border-color var(--pp-dur-fast) var(--pp-ease-modern),
    transform 130ms var(--pp-ease-modern);
}

.preset-chip:hover {
  background: var(--pp-fill-hover);
  color: var(--pp-text);
}

.preset-chip:active {
  transform: scale(0.95);
}

.preset-chip.is-active {
  background: var(--pp-accent-soft);
  border-color: color-mix(in srgb, var(--pp-accent) 30%, transparent);
  color: var(--pp-accent-text);
  font-weight: 600;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.field-label-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.field-label {
  font-size: 11.5px;
  font-weight: 500;
  color: var(--pp-text-secondary);
}

.field-help {
  font-size: 11px;
  line-height: 1.45;
  color: var(--pp-text-tertiary);
}

.saved-key-tag {
  font-size: 11px;
  font-weight: 500;
  color: var(--pp-success-text);
}

.key-input-row {
  display: flex;
  gap: 6px;
}

.key-input-wrap {
  position: relative;
  flex: 1;
  min-width: 0;
}

.key-input {
  padding-right: 30px;
}

.key-eye-btn {
  position: absolute;
  top: 50%;
  right: 4px;
  transform: translateY(-50%);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: none;
  border-radius: var(--pp-radius-xs);
  background: transparent;
  color: var(--pp-text-tertiary);
  cursor: pointer;
  transition:
    background-color var(--pp-dur-instant) var(--pp-ease-fast),
    color var(--pp-dur-instant) var(--pp-ease-fast);
}

.key-eye-btn:hover {
  background: var(--pp-fill-hover);
  color: var(--pp-text);
}

.status-pill {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  padding: 8px 10px;
  border-radius: var(--pp-radius-sm);
  font-size: 12px;
  line-height: 1.45;
}

.status-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
  flex-shrink: 0;
  margin-top: 6px;
}

.status-pill.is-ok {
  background: var(--pp-success-bg);
  color: var(--pp-success-text);
}

.status-pill.is-warn {
  background: var(--pp-warn-bg);
  color: var(--pp-warn-text);
}

.status-pill.is-err {
  background: var(--pp-danger-bg);
  color: var(--pp-danger-text);
  border: 1px solid color-mix(in srgb, var(--pp-danger-border) 70%, transparent);
}

.model-state-box {
  padding: 9px 10px;
  border-radius: var(--pp-radius-sm);
  border: 1px solid var(--pp-hairline);
  background: var(--pp-fill-subtle);
  color: var(--pp-text-secondary);
  font-size: 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.model-state-box.is-error {
  border-color: color-mix(in srgb, var(--pp-danger-border) 70%, transparent);
  background: var(--pp-danger-bg);
  color: var(--pp-danger-text);
}

.model-state-detail {
  font-size: 11.5px;
  line-height: 1.45;
  opacity: 0.92;
}

.model-state-actions {
  display: flex;
  gap: 6px;
  margin-top: 2px;
}

.settings-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  padding: 8px 10px;
  border-radius: var(--pp-radius-md);
  border: 1px solid var(--pp-hairline);
  background: var(--pp-card);
  box-shadow: var(--pp-card-shadow);
}

.settings-footer-right {
  display: flex;
  align-items: center;
  gap: 6px;
}

@media (prefers-reduced-motion: reduce) {
  .mode-card:active,
  .preset-chip:active {
    transform: none;
  }

  .mode-radio-dot {
    transition: opacity 100ms ease-out;
  }
}
</style>
