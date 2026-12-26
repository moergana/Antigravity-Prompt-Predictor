# Prompt Predictor for Google Antigravity

English | [简体中文](./README.zh-CN.md)

Context-aware **next-prompt prediction** for **Google Antigravity** — inspired by ChatGPT & Codex Composer Predictions, designed around a **review-first editable draft workflow** and **hot-swappable model backends**.

---

## Key Features

1. **Review-First Editable Draft Box (Never Auto-Sends)**
   - Clicking any predicted suggestion (or pressing `1`–`4`) fills it into the built-in editable composer box in the side panel instead of sending immediately (supports both **Standard** and 1-click **Compact** side-panel layouts, with `hideFloatingComposer: true`).
   - Review, edit, or append (`+`) multiple suggestions, then press your preferred send shortcut (**`Ctrl+Enter`** or **`Enter`**, configurable in settings or right beside the Send button, with IME composition protection), **Copy** to the native composer, or **Attach as Context** (`updateModelContext`).
2. **Composer-Style Quick Model & Mode Switcher**
   - A compact model selector sits right below the draft input box so you can always see the active model and switch models or modes in one click—complete with search filtering for long model lists.
   - In Subscription mode, the plugin **never hardcodes a specific model slug**: it automatically picks the first model returned by `agy models` (and gracefully falls back to the first available model if a previously saved model is retired). If the model list cannot be fetched, explicit error guidance is displayed across the quick switcher, banner, and settings.
3. **4 Hot-Swappable Prediction Backends (No Restart Required)**
   - **Subscription Models via `agy` CLI (Default)**: Keeps a pre-warmed persistent `agy --input-format stream-json --output-format stream-json --disable-slash-commands` background worker in an isolated temp directory (with automatic 12-turn / 15-min idle recycling, graceful EOF + process-tree cleanup, and one-shot fallback) to cut latency from ~20s cold starts down to ~4s warm predictions without polluting the main conversation context. Includes recursion guards (`AGY_PROMPT_PREDICTOR_INTERNAL=1`) and two-stage CLI install/login preflight checks.
   - **Main Agent → Side Panel Draft Box**: Zero external dependencies (no CLI or API key required). The active agent pushes suggestions to the review panel via `publish_suggestions`.
   - **Main Agent → Native Choice Card**: Zero external dependencies; renders Antigravity's native `ask_question` choice card directly in the conversation (works across App, CLI, and IDE; selecting an option submits immediately).
   - **Custom External API**: Connects to Google Gemini native REST API, OpenAI-compatible endpoints (OpenAI, DeepSeek, OpenRouter, local Ollama / LM Studio, etc.), or Anthropic Messages API with 1-click presets, masked key storage (`0600` file permissions), and connection testing.
4. **Multi-Conversation Isolation & Native Host Theme Synchronization**
   - Tracks up to 12 concurrent conversations independently by `conversationId` (per-session abort controllers, trigger queue, predictions, and unsent drafts) with an auto-appearing compact session switcher bar when working across multiple tabs.
   - Dynamically adapts to Antigravity's light, dark, and custom themes via MCP Apps host CSS variables (`--color-*`), `data-theme`, `color-scheme`, and `light-dark()` fallbacks.

---

## Installation & Usage

### Prerequisites
- **Node.js** `>= 20` and **pnpm**
- **Google Antigravity** (App / CLI / IDE)
- *(Optional, for default Mode 2)* Local `agy` CLI installed and signed in

### Build & Install Locally

```bash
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
3. Click any card (or press `1`–`4`) to fill the draft editor, tweak the text as needed, and press `Ctrl+Enter` or click **Confirm & Send** (or **Copy** into the native input box).
4. Use the **quick model switcher** at the bottom-left of the draft box to switch models or modes anytime, or click **Settings** for full configuration (suggestion count, context window turns, language, custom system prompt, and external API credentials).

---

## Development

```bash
# Type-check TypeScript
pnpm typecheck

# Run Vitest unit tests
pnpm test

# Build & stage clean plugin bundle to dist/plugin/
pnpm build

# Validate staged plugin strictly
pnpm validate
```

### Architecture Overview
- **Non-blocking `Stop` Hook (`src/hook/on-stop.ts`)**: Records latest turn metadata to `${PLUGIN_DATA}/latest-turn.json` in <30 ms for Modes 2 & 3 (with strict recursion and subagent guards); guides the active agent once per turn in Modes 1A & 1B.
- **Local Stdio MCP Server (`src/server/mcp-server.ts`)**: Watches for new turns, aborts stale in-flight predictions, runs background providers (`src/providers/`), serves the bundled MCP App (`ui://prompt-predictor/panel.html`), and exposes 7 MCP tools (`open_predictor_panel`, `publish_suggestions`, plus 5 app-only tools for state, config, preflight checks, manual triggers, and connection tests).
- **Single-File MCP App Frontend (`ui/`)**: Built with Vue 3 + Vite + `vite-plugin-singlefile` + `@modelcontextprotocol/ext-apps` to comply with Antigravity's strict `default-src 'none'` iframe CSP.

---

## License

See [LICENSE](./LICENSE).
