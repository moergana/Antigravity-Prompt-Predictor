import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { INTERNAL_RECURSION_ENV } from './process-guard.js';

const FALLBACK_DATA_DIR = join(
  homedir(),
  '.gemini',
  'antigravity',
  'plugin_data',
  'prompt-predictor'
);
const ACTIVE_DIR_POINTER = join(FALLBACK_DATA_DIR, 'active-data-dir.txt');
const CLI_DATA_DIR_RE = /[/\\]antigravity-cli[/\\]/i;
const ANTIGRAVITY_ROOT_RE = /[/\\]\.gemini[/\\]antigravity(?:-[a-z0-9_-]+)?$/i;
const PLUGIN_DATA_SUFFIX_RE = /[/\\]plugin_data[/\\]prompt-predictor$/i;

/**
 * Matches real Antigravity plugin installation roots (never a bare `/plugins/` segment,
 * because local source checkouts may live under a parent directory named `Plugins`).
 */
export const INSTALLED_PLUGIN_DIR_RE = /[/\\](?:\.gemini[/\\]config|\.?_?agents?)[/\\]plugins[/\\][^/\\]+$/i;

export interface DataPaths {
  dataDir: string;
  runtimeDir: string;
  installedPluginRoot?: string;
  configPath: string;
  statePath: string;
  triggerPath: string;
}

export interface ResolveDataDirOptions {
  /**
   * Persist the resolved path to `active-data-dir.txt` so hooks without
   * `PLUGIN_DATA` can locate it. Only long-lived GUI MCP servers should opt in.
   */
  persistPointer?: boolean;
  /**
   * Optional explicit plugin root override (primarily for tests verifying `.runtime/` storage).
   */
  pluginRoot?: string;
}

/**
 * Resolves the installed plugin root directory so ephemeral candidate predictions
 * (`predictions.json` / `latest-turn.json`) can live inside `<pluginRoot>/.runtime/`
 * and disappear automatically when the plugin is uninstalled or removed.
 */
export function resolveInstalledPluginRoot(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const testPluginRoot = env.PROMPT_PREDICTOR_PLUGIN_ROOT?.trim();
  if (testPluginRoot) {
    const resolved = resolve(testPluginRoot);
    return existsSync(join(resolved, 'plugin.json')) ? resolved : undefined;
  }

  if (env.VITEST || env.PROMPT_PREDICTOR_DATA_DIR?.trim()) {
    return undefined;
  }

  const fromEnv = env.PLUGIN_ROOT?.trim();
  if (fromEnv) {
    const resolved = resolve(fromEnv);
    if (existsSync(join(resolved, 'plugin.json'))) {
      return resolved;
    }
  }

  try {
    // From bundled `dist/server/mcp-server.mjs` or `dist/hook/on-stop.mjs` -> `<pluginRoot>`
    const candidate = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
    if (INSTALLED_PLUGIN_DIR_RE.test(candidate) && existsSync(join(candidate, 'plugin.json'))) {
      return candidate;
    }
  } catch {
    // Ignore resolution failures
  }

  return undefined;
}

/**
 * Extracts `<appDataDir>` from an Antigravity transcript path such as
 * `<appDataDir>/brain/<conversationId>/.../transcript.jsonl`.
 */
export function inferAppDataDirFromTranscriptPath(transcriptPath?: string): string | undefined {
  const trimmed = transcriptPath?.trim();
  if (!trimmed) return undefined;

  const resolvedTranscript = resolve(trimmed);
  const matcher = /[/\\]brain[/\\]/gi;
  const matchIndices: number[] = [];
  let match: RegExpExecArray | null;
  while ((match = matcher.exec(resolvedTranscript)) !== null) {
    matchIndices.push(match.index);
  }

  for (let i = matchIndices.length - 1; i >= 0; i -= 1) {
    const appDataDir = resolvedTranscript.slice(0, matchIndices[i]);
    if (!appDataDir || !existsSync(appDataDir)) continue;
    const looksLikeAntigravityRoot =
      existsSync(join(appDataDir, 'plugin_data')) ||
      existsSync(join(appDataDir, 'conversations')) ||
      ANTIGRAVITY_ROOT_RE.test(appDataDir);
    if (looksLikeAntigravityRoot) {
      return appDataDir;
    }
  }

  return undefined;
}

/**
 * Infers `<appDataDir>/plugin_data/prompt-predictor` from an Antigravity
 * transcript path such as `<appDataDir>/brain/<conversationId>/.../transcript.jsonl`.
 */
export function inferDataDirFromTranscriptPath(transcriptPath?: string): string | undefined {
  const appDataDir = inferAppDataDirFromTranscriptPath(transcriptPath);
  return appDataDir ? join(appDataDir, 'plugin_data', 'prompt-predictor') : undefined;
}

/**
 * Resolves a single shared data directory across both the MCP server
 * (which receives `--data-dir "${PLUGIN_DATA}"`) and the Stop hook
 * (which may run without `PLUGIN_DATA` exported in native hooks.json).
 */
export function resolveDataDir(explicitDir?: string, options?: ResolveDataDirOptions): string {
  const testOverride = process.env.PROMPT_PREDICTOR_DATA_DIR?.trim();
  if (testOverride) {
    return resolve(testOverride);
  }

  const candidate = explicitDir?.trim() || process.env.PLUGIN_DATA?.trim();
  if (candidate) {
    const resolved = resolve(candidate);
    if (
      options?.persistPointer === true &&
      process.env[INTERNAL_RECURSION_ENV] !== '1' &&
      !process.env.VITEST
    ) {
      persistActiveDataDirPointer(resolved);
    }
    return resolved;
  }

  const pointer = readActiveDataDirPointer();
  if (pointer) {
    return pointer;
  }

  return FALLBACK_DATA_DIR;
}

function persistActiveDataDirPointer(resolvedDir: string): void {
  if (resolvedDir === FALLBACK_DATA_DIR) {
    try {
      if (existsSync(ACTIVE_DIR_POINTER)) {
        unlinkSync(ACTIVE_DIR_POINTER);
      }
    } catch {
      // Non-fatal: stale pointer cleanup is best-effort.
    }
    return;
  }
  // Never let terminal `agy` CLI sessions hijack Desktop App's fallback pointer.
  if (CLI_DATA_DIR_RE.test(resolvedDir)) {
    return;
  }
  try {
    mkdirSync(FALLBACK_DATA_DIR, { recursive: true });
    writeFileSync(ACTIVE_DIR_POINTER, resolvedDir, { encoding: 'utf8', mode: 0o600 });
  } catch {
    // Non-fatal: fallback path remains usable if pointer write fails.
  }
}

function readActiveDataDirPointer(): string | undefined {
  try {
    if (!existsSync(ACTIVE_DIR_POINTER)) {
      return undefined;
    }
    const content = readFileSync(ACTIVE_DIR_POINTER, 'utf8').trim();
    if (!content) return undefined;
    const resolved = resolve(content);
    return existsSync(resolved) ? resolved : undefined;
  } catch {
    return undefined;
  }
}

function migrateLegacyRuntimeFiles(dataDir: string, runtimeDir: string, includeCliDir: boolean): void {
  const legacyDirs = [dataDir];
  if (includeCliDir) {
    legacyDirs.push(join(homedir(), '.gemini', 'antigravity-cli', 'plugin_data', 'prompt-predictor'));
  }

  for (const legacyDir of legacyDirs) {
    if (legacyDir === runtimeDir) continue;
    for (const filename of ['predictions.json', 'latest-turn.json']) {
      const legacyFile = join(legacyDir, filename);
      const targetFile = join(runtimeDir, filename);
      if (!existsSync(legacyFile)) continue;
      try {
        if (!existsSync(targetFile)) {
          copyFileSync(legacyFile, targetFile);
        }
        unlinkSync(legacyFile);
      } catch {
        // Best-effort migration; do not disrupt server startup
      }
    }
  }
}

export function getDataPaths(explicitDir?: string, options?: ResolveDataDirOptions): DataPaths {
  const dataDir = resolveDataDir(explicitDir, options);
  mkdirSync(dataDir, { recursive: true });

  const hasTestDataDirOverride = Boolean(process.env.PROMPT_PREDICTOR_DATA_DIR?.trim());
  const hasTestPluginRootOverride = Boolean(
    options?.pluginRoot?.trim() || process.env.PROMPT_PREDICTOR_PLUGIN_ROOT?.trim()
  );

  let installedPluginRoot: string | undefined;
  if (hasTestDataDirOverride && !hasTestPluginRootOverride) {
    installedPluginRoot = undefined;
  } else if (
    explicitDir?.trim() &&
    !options?.persistPointer &&
    !options?.pluginRoot &&
    !PLUGIN_DATA_SUFFIX_RE.test(resolve(explicitDir.trim()))
  ) {
    // Keep isolated unit-test temp directories fully self-contained
    installedPluginRoot = undefined;
  } else {
    installedPluginRoot = options?.pluginRoot
      ? resolve(options.pluginRoot)
      : resolveInstalledPluginRoot();
  }

  let runtimeDir = dataDir;
  if (installedPluginRoot) {
    try {
      const candidateRuntime = join(installedPluginRoot, '.runtime');
      mkdirSync(candidateRuntime, { recursive: true });
      runtimeDir = candidateRuntime;
    } catch {
      runtimeDir = dataDir;
    }
  }

  if (runtimeDir !== dataDir) {
    const includeCliDir = !process.env.VITEST && !hasTestPluginRootOverride;
    migrateLegacyRuntimeFiles(dataDir, runtimeDir, includeCliDir);
  }

  return {
    dataDir,
    runtimeDir,
    ...(installedPluginRoot ? { installedPluginRoot } : {}),
    configPath: join(dataDir, 'config.json'),
    statePath: join(runtimeDir, 'predictions.json'),
    triggerPath: join(runtimeDir, 'latest-turn.json')
  };
}

/**
 * Removes plugin runtime and `${PLUGIN_DATA}` directories during server shutdown
 * when the plugin installation manifest (`plugin.json`) has already been removed.
 */
export function cleanupDataDirsOnUninstall(paths: DataPaths): void {
  if (!paths.installedPluginRoot) return;
  if (existsSync(join(paths.installedPluginRoot, 'plugin.json'))) return;

  try {
    rmSync(paths.runtimeDir, { recursive: true, force: true });
  } catch {
    // Best-effort cleanup
  }
  try {
    rmSync(paths.dataDir, { recursive: true, force: true });
  } catch {
    // Best-effort cleanup
  }
}
