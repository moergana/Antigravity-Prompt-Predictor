import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const FALLBACK_DATA_DIR = join(
  homedir(),
  '.gemini',
  'antigravity',
  'plugin_data',
  'prompt-predictor'
);
const ACTIVE_DIR_POINTER = join(FALLBACK_DATA_DIR, 'active-data-dir.txt');

export interface DataPaths {
  dataDir: string;
  configPath: string;
  statePath: string;
  triggerPath: string;
}

/**
 * Resolves a single shared data directory across both the MCP server
 * (which receives `--data-dir "${PLUGIN_DATA}"`) and the Stop hook
 * (which may run without `PLUGIN_DATA` exported in native hooks.json).
 */
export function resolveDataDir(explicitDir?: string): string {
  const testOverride = process.env.PROMPT_PREDICTOR_DATA_DIR?.trim();
  if (testOverride) {
    return resolve(testOverride);
  }

  const candidate = explicitDir?.trim() || process.env.PLUGIN_DATA?.trim();
  if (candidate) {
    const resolved = resolve(candidate);
    persistActiveDataDirPointer(resolved);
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
    return content ? resolve(content) : undefined;
  } catch {
    return undefined;
  }
}

export function getDataPaths(explicitDir?: string): DataPaths {
  const dataDir = resolveDataDir(explicitDir);
  mkdirSync(dataDir, { recursive: true });
  return {
    dataDir,
    configPath: join(dataDir, 'config.json'),
    statePath: join(dataDir, 'predictions.json'),
    triggerPath: join(dataDir, 'latest-turn.json')
  };
}
