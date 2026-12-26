# Prompt Predictor for Google Antigravity

English | [简体中文](./README.zh-CN.md)

Context-aware **next-prompt prediction** for **Google Antigravity** — inspired by ChatGPT & Codex Composer Predictions, built around a **review-first WYSIWYG draft editor**, **smooth native-feeling motion**, **real multi-conversation titles**, and **hot-swappable model backends**.

---

## Screenshots

<table>
  <tr>
    <td align="center" width="50%">
      <img src="./docs/screenshots/panel-dark.png" alt="Dark Theme Main Panel and Rich Markdown Draft" width="350" /><br />
      <sub><b>Dark Theme · Main Panel &amp; Rich Markdown Draft</b></sub>
    </td>
    <td align="center" width="50%">
      <img src="./docs/screenshots/panel-light-hover.png" alt="Light Theme and Session Hover Info Card" width="350" /><br />
      <sub><b>Light Theme · Real Session Titles &amp; Hover Detail Card</b></sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="./docs/screenshots/editor-at-files.png" alt="Workspace File Mention Autocomplete" width="350" /><br />
      <sub><b><code>@</code> Workspace File &amp; Folder Mention Autocomplete</b></sub>
    </td>
    <td align="center" width="50%">
      <img src="./docs/screenshots/editor-slash-menu.png" alt="Slash Skill and Command Autocomplete" width="350" /><br />
      <sub><b><code>/</code> Skill &amp; Built-in Command Picker + Copy Guidance</b></sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="./docs/screenshots/model-switcher.png" alt="Quick Model and Mode Switcher Popover" width="350" /><br />
      <sub><b>Composer-Style Quick Model &amp; Mode Switcher</b></sub>
    </td>
    <td align="center" width="50%">
      <img src="./docs/screenshots/settings-dark.png" alt="Settings View with Sliding Controls" width="350" /><br />
      <sub><b>Settings · Sliding Segmented Controls &amp; Switches</b></sub>
    </td>
  </tr>
</table>

---

## Key Features

1. **Review-First WYSIWYG Markdown Draft Box (Never Auto-Sends)**
   - Clicking any predicted suggestion (or pressing `1`–`4`) fills it into the side panel's built-in **Tiptap / ProseMirror rich draft editor** rather than sending immediately (supports both **Standard** and 1-click **Compact** side-panel layouts with `hideFloatingComposer: true`).
   - Renders **ordered & bulleted lists** (`1. `, `- `, with `Enter` continuation and `Tab` / `Shift+Tab` indentation), **bold**, *italic*, inline `code`, blockquotes, and code blocks live as you edit, with full CJK IME composition protection and `Ctrl+Z` Undo/Redo, then serializes cleanly back to plain Markdown on Send or Copy.
   - Review, edit, or append (`+`) multiple suggestions, then press your preferred send shortcut (**`Ctrl+Enter`** or **`Enter`**, configurable right beside the Send button or in Settings), **Copy** to the native composer, or **Attach as Context** (`updateModelContext`).
2. **`@` Workspace File Mentions & `/` Skill / Command Autocomplete**
   - Type **`@`** (or click the `@` toolbar button) to fuzzy-search files and folders in the active conversation's workspace (automatically skipping `node_modules`, `.git`, `dist`, etc.) and insert atomic `@filename` pills that serialize to Antigravity's `@[fullPath]` reference syntax.
   - Type **`/`** (or click the `/` toolbar button) to browse installed **Antigravity Skills** (workspace `.agents/skills`, user global skills, installed plugin skills, and built-in skills) alongside built-in client slash commands (`/plan`, `/compact`, `/swarm`, etc., clearly badged with a copy-hint reminder when client-side composer interception is required).
3. **Real Antigravity Session Titles, Auto-Following & Dropdown Manager**
   - Tracks up to **50** concurrent conversations independently by `conversationId` (per-session abort controllers, trigger queues, predictions, and unsent drafts) inside a compact **searchable dropdown session selector** (search bar appears automatically above 5 sessions).
   - Automatically follows your active conversation via `annotations/<id>.pbtxt` `last_user_view_time` (releasing stale manual pins on switch) and resolves real Antigravity titles with recent prompt excerpts and workspace paths.
   - Supports **1-click physical per-session deletion** from the dropdown bar/rows (`delete_session_predictions`), **auto-purges** records when a conversation is deleted in Antigravity, and stores ephemeral prediction state inside `<pluginRoot>/.runtime/` so uninstalling the plugin removes everything cleanly.
4. **Fluid Motion & Native Host Theme Synchronization**
   - Layered canvas + elevated card hierarchy synced dynamically to Antigravity's light, dark, and custom themes via MCP Apps host CSS variables (`--color-*`), `data-theme`, `color-scheme`, and `light-dark()` fallbacks.
   - Staggered suggestion card entrances, diagonal shimmer loading skeletons, animated top-layer popovers, sliding pill segmented controls, draft arrival highlight pulse, and full `prefers-reduced-motion` support.
5. **4 Hot-Swappable Prediction Backends (No Restart Required)**
   - **Subscription Models via `agy` CLI (Default)**: Launches an on-demand `agy --input-format stream-json --output-format stream-json --disable-slash-commands` worker in an isolated temp directory (with passive recursion guard, 12-turn / 3-min idle tree-kill cleanup, stale temp sweep, and one-shot fallback), keeping idle memory down to a single ~35–60 MB MCP server with zero idle CLI processes while avoiding main conversation pollution. Dynamically picks the first model from `agy models` (never hardcodes a model slug) and performs two-stage CLI install/login preflight checks.
   - **Main Agent → Side Panel Draft Box**: Zero external dependencies; the active agent pushes candidates to the draft panel via `publish_suggestions`.
   - **Main Agent → Native Choice Card**: Zero external dependencies; triggers Antigravity's native `ask_question` choice card directly in chat (App / CLI / IDE).
   - **Custom External API**: Supports Google Gemini native REST API, OpenAI-compatible endpoints (OpenAI, DeepSeek, OpenRouter, local Ollama / LM Studio, etc.), and Anthropic Messages API with 1-click presets, masked key storage (`0600` permissions), and connection testing.

---

## Installation & Usage

### Prerequisites
- **Node.js** `>= 20`
- **Google Antigravity** (App / CLI / IDE)
- *(Optional, for default Subscription mode)* Local `agy` CLI installed and signed in
- *(Only needed if building from source)* **pnpm**

### Option 1: Install Prebuilt Release (Recommended · No Compilation)

The prebuilt archive contains zero `node_modules` and zero native binaries — one universal `.zip` works across **Windows, macOS, and Linux**:

1. Download the latest `prompt-predictor-v*.zip` from [GitHub Releases](https://github.com/moergana/Antigravity-Prompt-Predictor/releases/latest).
2. Extract it into your Antigravity plugins folder so `plugin.json` is located at `.../plugins/prompt-predictor/plugin.json`:
   - **Windows (PowerShell)**:
     ```powershell
     New-Item -ItemType Directory -Force "$env:USERPROFILE\.gemini\config\plugins" | Out-Null
     Expand-Archive -Path .\prompt-predictor-v0.2.1.zip -DestinationPath "$env:USERPROFILE\.gemini\config\plugins" -Force
     ```
   - **macOS / Linux**:
     ```bash
     mkdir -p ~/.gemini/config/plugins
     unzip -o prompt-predictor-v0.2.1.zip -d ~/.gemini/config/plugins/
     ```
3. Open Antigravity (if upgrading from an older version, restart the MCP server under **Plugins → Installed → Prompt Predictor → MCP → ⋮ → Restart** or restart Antigravity).

### Option 2: Build & Install from Source

```bash
git clone https://github.com/moergana/Antigravity-Prompt-Predictor.git
cd Antigravity-Prompt-Predictor
pnpm install
pnpm deploy:local
```

`pnpm deploy:local` performs:
1. Bundles the MCP server (`dist/server/mcp-server.mjs`), Stop hook (`dist/hook/on-stop.mjs`), and single-file Vue 3 MCP App UI (`dist/ui/panel.html`);
2. Stages a zero-dependency plugin bundle in `dist/plugin/`;
3. Copies the bundle in-place to `~/.gemini/config/plugins/prompt-predictor`;
4. Runs `agy plugin validate dist/plugin --strict`.

### Using the Plugin in Antigravity
1. Click **`+`** in the Antigravity right side pane and select **Prompt Predictor** (or ask your agent to open the Prompt Predictor panel).
2. After each completed assistant turn, predicted next prompts appear automatically.
3. Click any card (or press `1`–`4`) to fill the rich draft editor, refine with Markdown lists, `@` files, or `/` skills, and press `Ctrl+Enter` (or `Enter`) to send — or click **Copy** for the native input box.
4. Use the **quick model switcher** at the bottom-left of the draft box to switch models or modes anytime, or click the **Settings** gear icon for full configuration.

---

## Development

```bash
# Type-check TypeScript
pnpm typecheck

# Run Vitest unit tests (9 suites / 30 tests)
pnpm test

# Build & stage clean plugin bundle to dist/plugin/
pnpm build

# Package cross-platform prebuilt ZIP + SHA256SUMS.txt into dist/release/
pnpm pack:release

# Validate staged plugin strictly
pnpm validate
```

### Architecture Overview
- **Non-blocking `Stop` Hook (`src/hook/on-stop.ts`)**: Records latest turn metadata to `${PLUGIN_DATA}/latest-turn.json` in <30 ms for Subscription & Custom API modes (with strict recursion, continuation, and subagent guards); guides the active agent once per turn in built-in modes.
- **Local Stdio MCP Server (`src/server/mcp-server.ts`)**: Manages per-conversation background prediction queues, resolves real Antigravity conversation titles (`src/shared/antigravity-meta.ts`), indexes workspace files & installed skills (`src/shared/workspace-discovery.ts`), serves `ui://prompt-predictor/panel.html`, and exposes 9 MCP tools (`open_predictor_panel`, `publish_suggestions`, plus 7 app-only tools for state, config, preflight checks, manual triggers, connection tests, file search, and slash discovery).
- **Single-File MCP App Frontend (`ui/`)**: Built with Vue 3 + Tiptap/ProseMirror + Vite + `vite-plugin-singlefile` + `@modelcontextprotocol/ext-apps` to comply with Antigravity's strict `default-src 'none'` iframe CSP.

---

## License

See [LICENSE](./LICENSE).
