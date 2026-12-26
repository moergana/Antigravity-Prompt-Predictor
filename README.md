# Prompt Predictor for Google Antigravity

根据当前对话上下文自动预测“下一句提示词”，并在右侧边栏提供**先填充、后审查修改、再手动发送**的安全草稿箱交互。

## 核心特性

1. **审查优先的草稿交互**：点击任意预测候选词**不会直接发出**，而是填充到右侧边栏内的可编辑草稿框中供审查、改写，确认后再点击「确认发送」或「复制」粘贴到原生输入框。
2. **多种模型后端热切换（无需重启）**：
   - **模式 1A（内置主 Agent → 侧边栏草稿箱）**：零外部依赖、免配 API、免装 CLI，由当前主对话生成候选并推送到侧边栏。
   - **模式 1B（内置主 Agent → 原生 `ask_question` 卡片）**：适合 CLI / IDE 或极简点选场景。
   - **模式 2（订阅账号模型 · `agy` CLI 无头模式，默认）**：自动检测本机是否安装并登录 `agy`，后台调用当前订阅可用的轻量模型（如 `gemini-4-hydrogen-low`、`gemini-helium-low`），不污染主对话上下文。
   - **模式 3（自定义外部 API）**：支持 Google Gemini 原生 API、OpenAI 兼容接口（OpenAI / DeepSeek / OpenRouter / 本地 Ollama 等）及 Anthropic Messages API。
3. **`agy` 两级预检与优雅引导**：未安装或未登录 `agy` 时在面板顶部提示安装/登录方式，并提供一键切换至模式 1A 或模式 3。

## 使用方法

1. 在 Antigravity App 右侧边栏点击 **`+`** → **Prompt Predictor** 打开侧边栏面板（或直接对 Agent 说“打开 Prompt Predictor 面板”）。
2. 每轮对话结束后，面板自动更新预测候选建议；点击建议（或按 `1` / `2` / `3`）填入下方草稿框。
3. 在草稿框内修改确认后，按 `Ctrl+Enter` 或点击 **确认发送** 发出，或点击 **复制** 粘贴至原生底部输入框搭配 `@` / `/` 使用。

## 本地开发

```bash
pnpm install
pnpm build
pnpm test
pnpm validate
```
