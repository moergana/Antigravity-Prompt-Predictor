# Prompt Predictor for Google Antigravity

[English](./README.md) | 简体中文

为 **Google Antigravity** 打造的上下文感知**下一句提示词预测**插件——参考 ChatGPT 与 Codex 的 Composer Predictions 体验，集**先审查编辑的所见即所得草稿箱**、**灵动细腻的原生感交互动效**、**真实多会话标题识别**以及**4 种模型后端免重启热切换**于一体。

---

## 效果演示

<table>
  <tr>
    <td align="center" width="50%">
      <img src="./docs/screenshots/panel-dark.png" alt="深色主题主面板与富文本草稿框" width="350" /><br />
      <sub><b>深色主题 · 主面板与所见即所得 Markdown 草稿框</b></sub>
    </td>
    <td align="center" width="50%">
      <img src="./docs/screenshots/panel-light-hover.png" alt="浅色主题与会话悬浮详情卡" width="350" /><br />
      <sub><b>浅色主题 · 真实会话名称与悬浮详情卡片</b></sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="./docs/screenshots/editor-at-files.png" alt="工作区文件引用补全浮层" width="350" /><br />
      <sub><b><code>@</code> 工作区文件与目录模糊引用浮层</b></sub>
    </td>
    <td align="center" width="50%">
      <img src="./docs/screenshots/editor-slash-menu.png" alt="Skill 与内置命令补全浮层" width="350" /><br />
      <sub><b><code>/</code> Skill 与内置命令补全 + 客户端命令提醒</b></sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="./docs/screenshots/model-switcher.png" alt="快捷模型与模式切换浮层" width="350" /><br />
      <sub><b>类原生输入框的快捷模型 / 模式切换浮层</b></sub>
    </td>
    <td align="center" width="50%">
      <img src="./docs/screenshots/settings-dark.png" alt="设置页滑动分段控件与开关" width="350" /><br />
      <sub><b>设置页 · 滑动胶囊分段控件与阻尼开关</b></sub>
    </td>
  </tr>
</table>

---

## 核心特性

1. **审查优先的所见即所得 Markdown 草稿箱（绝不自动误发）**
   - 点击任意预测候选卡片（或按数字键 `1`–`4`）仅将内容填入右侧边栏内置的 **Tiptap / ProseMirror 富文本草稿框**，**不会直接发出**（支持顶栏一键切换「精简 / 标准」布局并启用 `hideFloatingComposer: true`）。
   - 编辑时实时渲染**有序 / 无序列表**（输入 `1. ` / `- ` 自动转换，支持回车续行与 `Tab` / `Shift+Tab` 缩进）、**粗体**、*斜体*、行内 `代码`、引用块与代码块；内置中文输入法（IME）选词防误发与 `Ctrl+Z` 撤销/重做，发送或复制时无损还原为标准纯 Markdown 文本。
   - 支持自由修改、多条拼接（`+ 追加`），确认后可按自定义快捷键（**`Ctrl+Enter`** 或 **`Enter`**，可在发送按钮旁或设置页一键切换）直接发送，或点击 **复制** 粘贴至原生底部输入框，亦可点击 **附为上下文**（`updateModelContext`）挂载为上下文胶囊。
2. **`@` 指定工作区文件 & `/` 调用 Skill 与内置命令**
   - 输入 **`@`**（或点击底部 `@` 按钮）实时模糊检索当前会话工作区的文件与目录（自动忽略 `node_modules`、`.git`、`dist` 等干扰目录），选中后插入可整体删除的 `@文件名` 彩色胶囊，发送时自动转为 Antigravity 识别的 `@[完整路径]` 格式。
   - 输入 **`/`**（或点击底部 `/` 按钮）快速浏览并插入已安装的 **Antigravity Skills**（工作区 `.agents/skills`、全局 Skills、已安装插件 Skills、内置 Skills）以及客户端内置快捷命令（如 `/plan`、`/compact`、`/swarm` 等，对需原生输入框拦截的命令自动标注「需复制」提示）。
3. **多会话并发隔离、焦点自动跟随与下拉会话管理**
   - 按 `conversationId` 独立维护最多 **50** 个并发会话的触发队列、在途取消控制、预测结果与未发送草稿，并升级为紧凑的**可搜索下拉会话列表**（超过 5 个会话自动启用筛选框）。
   - 解析 `annotations/<id>.pbtxt` 的 `last_user_view_time` 在切换 Antigravity 对话时**自动跟随**（主动解除旧的手动固定），同时展示真实会话名称、最近对话节选与工作区目录。
   - 顶栏与下拉列表行内均支持**一键物理删除**指定会话候选（`delete_session_predictions`）；会话在 Antigravity 中删除后自动回收，且运行期候选文件存放在 `<pluginRoot>/.runtime/` 下，**卸载插件时自动彻底清除**。
4. **细腻动效与 Antigravity 宿主深浅色原生融合**
   - 采用轻盈的画布 + 悬浮卡片层级，通过 MCP Apps 宿主 CSS 变量（`--color-*`）、`data-theme`、`color-scheme` 与 `light-dark()` 回退机制无缝适配浅色、深色及自定义主题。
   - 内置候选卡片交错入场、斜扫流光骨架屏、草稿接收光晕反馈、顶层展开/收起浮层、滑动胶囊分段控件与阻尼开关，并完整尊重系统「减弱动态效果（`prefers-reduced-motion`）」偏好。
5. **4 种模型调用方式热切换（无需重启）**
   - **订阅账号模型（`agy` CLI，默认）**：在独立临时目录按需懒启动 `agy --input-format stream-json --output-format stream-json --disable-slash-commands` 流式工作进程（内置被动防递归守卫、12 轮 / 空闲 3 分钟自动树杀回收、残留临时目录清扫及单次调用兜底），空闲稳态仅保留单个 ~35–60 MB 的 MCP 服务进程且零残留 CLI 进程，不污染主对话。动态选用 `agy models` 首位（不写死任何模型名），并内置两级 CLI 安装/登录预检。
   - **主对话生成 → 侧边栏草稿箱**：零外部依赖（免装 CLI、免配 API Key），由当前主 Agent 通过 `publish_suggestions` 将候选建议推送到右侧边栏草稿面板。
   - **主对话生成 → 原生选择卡片**：零外部依赖，直接在主对话弹出 Antigravity 原生 `ask_question` 交互选择卡片（App / CLI / IDE 全端通用）。
   - **自定义外部 API**：支持 Google Gemini 原生 REST API、OpenAI 兼容接口（OpenAI / DeepSeek / OpenRouter / 本地 Ollama & LM Studio 等）及 Anthropic Messages API；内置 5 家常用预设、API Key 脱敏与 `0600` 权限保存，支持连通性测试。

---

## 安装与使用

### 环境要求
- **Node.js** `>= 20`
- **Google Antigravity**（App / CLI / IDE）
- *（可选，默认订阅模型模式所需）* 本机已安装并登录 `agy` CLI
- *（仅从源码自行编译时需要）* **pnpm**

### 方式一：下载预编译 Release 包安装（推荐 · 免编译）

预编译包不含任何 `node_modules` 与平台二进制扩展，**一份压缩包即可在 Windows / macOS / Linux 全平台通用**：

1. 前往 [GitHub Releases](https://github.com/moergana/Antigravity-Prompt-Predictor/releases/latest) 下载最新的 `prompt-predictor-v*.zip`；
2. 解压到 Antigravity 插件目录，使 `plugin.json` 位于 `.../plugins/prompt-predictor/plugin.json`：
   - **Windows（PowerShell）**：
     ```powershell
     New-Item -ItemType Directory -Force "$env:USERPROFILE\.gemini\config\plugins" | Out-Null
     Expand-Archive -Path .\prompt-predictor-v0.2.1.zip -DestinationPath "$env:USERPROFILE\.gemini\config\plugins" -Force
     ```
     *(也可以直接手动解压压缩包，将里面的 `prompt-predictor` 文件夹复制到 `%USERPROFILE%\.gemini\config\plugins\`。)*
   - **macOS / Linux**：
     ```bash
     mkdir -p ~/.gemini/config/plugins
     unzip -o prompt-predictor-v0.2.1.zip -d ~/.gemini/config/plugins/
     ```
3. 打开 Antigravity 即可自动识别插件（若从旧版本覆盖升级，请在 **Plugins → Installed → Prompt Predictor → MCP → ⋮ → Restart** 重启一次 MCP 服务，或重启 Antigravity）。

### 方式二：从源码本地构建与安装

```bash
git clone https://github.com/moergana/Antigravity-Prompt-Predictor.git
cd Antigravity-Prompt-Predictor
pnpm install
pnpm deploy:local
```

`pnpm deploy:local` 会依次完成：
1. 打包后端 MCP Server（`dist/server/mcp-server.mjs`）、`Stop` Hook（`dist/hook/on-stop.mjs`）及单文件 Vue 3 MCP App 前端（`dist/ui/panel.html`）；
2. 将零运行依赖产物聚合至 `dist/plugin/`；
3. 原地同步安装至 `~/.gemini/config/plugins/prompt-predictor`；
4. 执行 `agy plugin validate dist/plugin --strict` 官方严格校验。

### 在 Antigravity 中使用
1. 在 Antigravity 右侧边栏点击 **`+`** → 选择 **Prompt Predictor** 打开面板（或直接在对话中让 Agent 打开 Prompt Predictor 面板）。
2. 每轮对话结束后，候选提示词会自动刷新；点击卡片（或按 `1`–`4`）将内容填入下方富文本草稿框。
3. 审查修改时可使用 Markdown 列表、`@` 引用文件或 `/` 调用 Skill，完成后按 `Ctrl+Enter`（或 `Enter`）发送，或点击 **复制** 粘贴至原生底部输入框。
4. 点击草稿框左下角的**快捷模型按钮**可随时查看并切换模型或模式；点击右上角齿轮按钮进入**设置页**调整完整选项。

---

## 本地开发命令

```bash
# TypeScript 类型检查
pnpm typecheck

# 运行 Vitest 单元测试（9 套件 / 30 项测试）
pnpm test

# 构建并生成纯净插件包至 dist/plugin/
pnpm build

# 打包跨平台预编译 Release 压缩包与 SHA256 校验文件至 dist/release/
pnpm pack:release

# 执行官方严格插件校验
pnpm validate
```

### 架构简述
- **非阻塞 `Stop` Hook（`src/hook/on-stop.ts`）**：订阅与自定义 API 模式下仅将本轮元信息写入 `${PLUGIN_DATA}/latest-turn.json` 后毫秒级退出（含防递归、跳过子代理与异常结束保护）；主对话模式下单轮最多引导主 Agent 补充生成一次。
- **本地 Stdio MCP Server（`src/server/mcp-server.ts`）**：监听多会话轮次事件、通过 `AbortController` 按会话取消过期请求、读取 Antigravity 真实会话标题（`src/shared/antigravity-meta.ts`）、提供工作区文件与 Skill 检索（`src/shared/workspace-discovery.ts`）、提供 `ui://prompt-predictor/panel.html` 资源及 9 个 MCP 工具。
- **单文件 MCP App 前端（`ui/`）**：基于 Vue 3 + Tiptap/ProseMirror + Vite + `vite-plugin-singlefile` + `@modelcontextprotocol/ext-apps` 构建，无外部资源请求，完全符合 Antigravity 隔离 iframe 的严格 CSP 约束。

---

## 许可证

详见 [LICENSE](./LICENSE)。
