<template>
  <section class="settings-panel">
    <div class="settings-block">
      <div class="block-title">模型调用模式</div>
      <div class="mode-grid">
        <label
          v-for="opt in MODE_OPTIONS"
          :key="opt.value"
          class="mode-card"
          :class="{ 'is-active': form.mode === opt.value }"
        >
          <input v-model="form.mode" type="radio" :value="opt.value" class="mode-radio" />
          <div class="mode-card-body">
            <div class="mode-card-title">
              {{ opt.title }}
              <span v-if="opt.badge" class="pp-badge">{{ opt.badge }}</span>
            </div>
            <div class="mode-card-desc">{{ opt.desc }}</div>
          </div>
        </label>
      </div>
    </div>

    <!-- Subscription (agy CLI) -->
    <div v-if="form.mode === 'subscription'" class="settings-block">
      <div class="block-head">
        <span class="block-title">订阅账号模型（agy CLI）</span>
        <button class="pp-btn pp-btn-sm" :disabled="busy" @click="$emit('recheck-agy')">
          刷新模型列表
        </button>
      </div>

      <div
        class="status-pill"
        :class="agyStatus.authenticated && agyStatus.models.length > 0 ? 'is-ok' : agyStatus.checkedAt ? 'is-err' : 'is-warn'"
      >
        {{ agyStatus.message }}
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
            <button type="button" class="pp-btn pp-btn-sm" :disabled="busy" @click="$emit('recheck-agy')">
              重新获取模型列表
            </button>
          </div>
        </div>
        <span class="field-help">
          默认自动选用获取到的模型列表第一位；你也可以随时在对话框底部快捷按钮或此处切换其他模型。
        </span>
      </div>
    </div>

    <!-- Custom External API -->
    <div v-if="form.mode === 'custom_api'" class="settings-block">
      <div class="block-title">自定义外部 API（支持 Gemini 及其他厂商）</div>

      <div class="preset-row">
        <button
          v-for="preset in API_PRESETS"
          :key="preset.name"
          type="button"
          class="pp-btn pp-btn-sm"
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
        <input v-model="form.apiModel" class="pp-input" placeholder="例如：gemini-2.5-flash / gpt-4o-mini / deepseek-chat" />
      </label>

      <label class="field">
        <div class="field-label-row">
          <span class="field-label">API Key</span>
          <span v-if="config.customApi.hasApiKey && !form.clearApiKey" class="saved-key-tag">
            已保存：{{ config.customApi.apiKeyMasked }}
          </span>
        </div>
        <div class="key-input-row">
          <input
            v-model="form.apiKeyInput"
            type="password"
            class="pp-input"
            autocomplete="off"
            :placeholder="config.customApi.hasApiKey ? '留空表示保留已保存密钥，或输入新密钥覆盖' : '本地 Ollama 可留空'"
          />
          <button
            v-if="config.customApi.hasApiKey"
            type="button"
            class="pp-btn pp-btn-sm"
            @click="clearExistingKey"
          >
            清除
          </button>
        </div>
      </label>
    </div>

    <!-- Side Panel Layout & Interaction -->
    <div class="settings-block">
      <div class="block-title">界面与发送交互</div>

      <label class="switch-row">
        <span>右侧边栏默认使用精简布局</span>
        <input v-model="form.panelCompact" type="checkbox" />
      </label>
      <span class="field-help">
        压缩右侧边栏的卡片间距与草稿区高度，更适合窄屏停靠；也可在侧边栏顶部随时一键切换。
      </span>

      <label class="field">
        <span class="field-label">草稿编辑区发送快捷键</span>
        <select v-model="form.sendShortcut" class="pp-select">
          <option value="ctrl_enter">Ctrl + Enter 发送（Enter 换行，防误触推荐）</option>
          <option value="enter">Enter 直接发送（Shift + Enter 换行）</option>
        </select>
        <span class="field-help">
          也可点击草稿框右下角发送按钮旁的快捷键标签即时切换；中文输入法选词期间按 Enter 不会误发。
        </span>
      </label>
    </div>

    <!-- General Preferences -->
    <div class="settings-block">
      <div class="block-title">通用预测设置</div>

      <label class="switch-row">
        <span>每轮回复结束后自动触发预测</span>
        <input v-model="form.autoTrigger" type="checkbox" />
      </label>

      <div class="two-col">
        <label class="field">
          <span class="field-label">候选条数</span>
          <select v-model.number="form.suggestionCount" class="pp-select">
            <option :value="1">1 条</option>
            <option :value="2">2 条</option>
            <option :value="3">3 条（推荐）</option>
            <option :value="4">4 条</option>
          </select>
        </label>

        <label class="field">
          <span class="field-label">读取最近轮数</span>
          <select v-model.number="form.contextTurns" class="pp-select">
            <option :value="1">最近 1 轮</option>
            <option :value="2">最近 2 轮（推荐）</option>
            <option :value="3">最近 3 轮</option>
            <option :value="4">最近 4 轮</option>
            <option :value="5">最近 5 轮</option>
          </select>
        </label>
      </div>

      <label class="field">
        <span class="field-label">预测输出语言</span>
        <select v-model="form.language" class="pp-select">
          <option value="auto">自动跟随对话语言</option>
          <option value="zh">强制简体中文</option>
          <option value="en">Force English</option>
        </select>
      </label>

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

    <div v-if="testResult" class="status-pill" :class="testResult.ok ? 'is-ok' : 'is-err'">
      {{ testResult.message }}
    </div>

    <div class="settings-footer">
      <button class="pp-btn" :disabled="busy" @click="runTest">测试当前配置</button>
      <div class="settings-footer-right">
        <button class="pp-btn pp-btn-ghost" @click="$emit('close')">返回</button>
        <button class="pp-btn pp-btn-primary" :disabled="busy" @click="save">保存设置</button>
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
  const saved = await props.onSave(buildPatch());
  if (!saved) return;
  form.apiKeyInput = '';
  form.clearApiKey = false;
  testResult.value = await props.onTest();
}
</script>

<style scoped>
.settings-panel {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding-bottom: 12px;
}

.settings-block {
  display: flex;
  flex-direction: column;
  gap: 9px;
  padding: 11px 12px;
  border-radius: 9px;
  border: 1px solid var(--pp-border);
  background: var(--pp-surface);
}

.block-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.block-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--pp-text);
}

.mode-grid {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.mode-card {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid var(--pp-border);
  background: var(--pp-bg);
  cursor: pointer;
}

.mode-card.is-active {
  border-color: var(--pp-accent);
  background: var(--pp-accent-bg);
}

.mode-radio {
  margin-top: 3px;
}

.mode-card-body {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.mode-card-title {
  font-size: 12.5px;
  font-weight: 600;
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.mode-card-desc {
  font-size: 11.5px;
  color: var(--pp-text-secondary);
}

.preset-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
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
  color: var(--pp-text-tertiary);
}

.saved-key-tag {
  font-size: 11px;
  color: var(--pp-success-text);
}

.key-input-row {
  display: flex;
  gap: 6px;
}

.two-col {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}

.switch-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12.5px;
  cursor: pointer;
}

.status-pill {
  padding: 8px 10px;
  border-radius: 7px;
  font-size: 12px;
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
  border: 1px solid var(--pp-danger-border);
}

.model-state-box {
  padding: 9px 10px;
  border-radius: 7px;
  border: 1px solid var(--pp-border);
  background: var(--pp-bg);
  color: var(--pp-text-secondary);
  font-size: 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.model-state-box.is-error {
  border-color: var(--pp-danger-border);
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
}

.settings-footer-right {
  display: flex;
  gap: 6px;
}
</style>
