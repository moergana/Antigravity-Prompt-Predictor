import { spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sweepStaleAgyTempDirs } from '../src/providers/agy-cli-provider.js';
import { PromptPredictorService } from '../src/server/mcp-server.js';
import { inferDataDirFromTranscriptPath } from '../src/shared/paths.js';
import {
  INTERNAL_RECURSION_ENV,
  isHeadlessAgyCommandLine,
  shouldRunMcpInPassiveMode
} from '../src/shared/process-guard.js';
import { PluginStore } from '../src/shared/store.js';

const tempDirs: string[] = [];

function makeTempDir(prefix: string, baseDir = tmpdir()): string {
  const dir = mkdtempSync(join(baseDir, prefix));
  tempDirs.push(dir);
  return dir;
}

function waitForExit(child: ReturnType<typeof spawn>, timeoutMs: number): Promise<number | null> {
  return new Promise((resolveExit, rejectExit) => {
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // Ignore
      }
      rejectExit(new Error(`Process did not exit within ${timeoutMs}ms`));
    }, timeoutMs);
    child.once('exit', (code) => {
      clearTimeout(timer);
      resolveExit(code);
    });
    child.once('error', (err) => {
      clearTimeout(timer);
      rejectExit(err);
    });
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('process-guard & recursion prevention', () => {
  it('classifies headless agy/antigravity-cli commands accurately and excludes hub/interactive runs', () => {
    expect(isHeadlessAgyCommandLine('agy -p "hello"')).toBe(true);
    expect(
      isHeadlessAgyCommandLine(
        'C:\\Users\\kira\\AppData\\Local\\agy\\bin\\agy.exe --model gemini-4-neon-high --disable-slash-commands --input-format stream-json --output-format stream-json'
      )
    ).toBe(true);
    expect(isHeadlessAgyCommandLine('/usr/local/bin/antigravity-cli --output-format json')).toBe(true);

    expect(isHeadlessAgyCommandLine('agy')).toBe(false);
    expect(isHeadlessAgyCommandLine('agy --hub --hub-port 4400')).toBe(false);
    expect(isHeadlessAgyCommandLine('agy remote-control start')).toBe(false);
    expect(
      isHeadlessAgyCommandLine('C:\\Program Files\\Antigravity\\language_server.exe --standalone')
    ).toBe(false);
    expect(isHeadlessAgyCommandLine('node dist/server/mcp-server.mjs')).toBe(false);
  });

  it('immediately enters passive mode when AGY_PROMPT_PREDICTOR_INTERNAL=1 is set', async () => {
    const passive = await shouldRunMcpInPassiveMode({ [INTERNAL_RECURSION_ENV]: '1' }, 0);
    expect(passive).toBe(true);
  });
});

describe('paths isolation & transcript inference', () => {
  it('infers <appDataDir>/plugin_data/prompt-predictor from transcript paths', () => {
    const fakeRoot = makeTempDir('pp-agy-root-');
    const transcript = join(
      fakeRoot,
      'brain',
      'conv-123',
      '.system_generated',
      'logs',
      'transcript.jsonl'
    );
    mkdirSync(join(fakeRoot, 'plugin_data'), { recursive: true });
    mkdirSync(join(fakeRoot, 'brain', 'conv-123', '.system_generated', 'logs'), { recursive: true });
    writeFileSync(transcript, '{}\n', 'utf8');

    expect(inferDataDirFromTranscriptPath(transcript)).toBe(
      join(fakeRoot, 'plugin_data', 'prompt-predictor')
    );
    expect(inferDataDirFromTranscriptPath('')).toBeUndefined();
    expect(inferDataDirFromTranscriptPath(join(tmpdir(), 'unrelated.jsonl'))).toBeUndefined();
  });

  it('does not touch active-data-dir.txt when constructing PluginStore without persistPointer', () => {
    const pointerPath = join(
      homedir(),
      '.gemini',
      'antigravity',
      'plugin_data',
      'prompt-predictor',
      'active-data-dir.txt'
    );
    const before = existsSync(pointerPath) ? readdirSync(join(pointerPath, '..')) : null;

    const dir = makeTempDir('pp-store-no-ptr-');
    const store = new PluginStore(dir);
    store.updateConfig({ autoTrigger: false });

    const after = existsSync(pointerPath) ? readdirSync(join(pointerPath, '..')) : null;
    expect(after).toEqual(before);
    expect(store.dataDir).toBe(resolve(dir));
  });
});

describe('stale temp dir sweep & signature-based polling', () => {
  it('sweeps only stale agy-pp-* temp dirs while keeping fresh dirs untouched', () => {
    const staleDir = makeTempDir('agy-pp-worker-stale-');
    const freshDir = makeTempDir('agy-pp-oneshot-fresh-');
    const oldTime = new Date(Date.now() - 60 * 60 * 1000);
    utimesSync(staleDir, oldTime, oldTime);

    const removed = sweepStaleAgyTempDirs(30 * 60 * 1000);
    expect(removed).toBeGreaterThanOrEqual(1);
    expect(existsSync(staleDir)).toBe(false);
    expect(existsSync(freshDir)).toBe(true);
  });

  it('detects new turn triggers via file signature without missing updates', () => {
    const dir = makeTempDir('pp-sig-poll-');
    const service = new PromptPredictorService(dir);
    service.store.updateConfig({ mode: 'custom_api', autoTrigger: true });

    const execSpy = vi
      .spyOn(service, 'executeBackgroundPrediction')
      .mockResolvedValue(undefined);

    expect(service.store.getTriggerFileSignature()).toBe('');

    // Unchanged empty state skips execution
    (service as unknown as { checkForNewTurnTrigger: () => void }).checkForNewTurnTrigger();
    expect(execSpy).not.toHaveBeenCalled();

    service.store.writeLatestTrigger({
      eventId: 'evt-sig-1',
      conversationId: 'conv-sig',
      transcriptPath: join(dir, 't.jsonl'),
      lastUserInput: 'hello',
      timestamp: '2026-12-26T00:00:00Z'
    });
    expect(service.store.getTriggerFileSignature().length).toBeGreaterThan(0);

    (service as unknown as { checkForNewTurnTrigger: () => void }).checkForNewTurnTrigger();
    expect(execSpy).toHaveBeenCalledTimes(1);
    expect(execSpy).toHaveBeenCalledWith(expect.objectContaining({ eventId: 'evt-sig-1' }));

    // Re-running poll with unchanged trigger file is a no-op
    (service as unknown as { checkForNewTurnTrigger: () => void }).checkForNewTurnTrigger();
    expect(execSpy).toHaveBeenCalledTimes(1);
  });
});

describe('mcp-server stdio subprocess lifecycle', () => {
  const serverEntry = resolve(import.meta.dirname, '..', 'dist', 'server', 'mcp-server.mjs');

  it('exits cleanly on stdin EOF in passive mode without touching --data-dir', async () => {
    expect(existsSync(serverEntry)).toBe(true);
    const dataDir = makeTempDir('pp-passive-data-');
    const child = spawn(process.execPath, [serverEntry, '--data-dir', dataDir], {
      env: {
        ...process.env,
        [INTERNAL_RECURSION_ENV]: '1'
      },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true
    });

    const exitPromise = waitForExit(child, 2500);
    // Allow startup to settle, then close stdin as Windows hosts do on restart/exit
    setTimeout(() => child.stdin?.end(), 120);
    const exitCode = await exitPromise;

    expect(exitCode).toBe(0);
    expect(readdirSync(dataDir)).toEqual([]);
  });

  it('exits cleanly on stdin EOF in active mode without leaving zombie processes', async () => {
    expect(existsSync(serverEntry)).toBe(true);
    const dataDir = makeTempDir('pp-active-data-');
    writeFileSync(
      join(dataDir, 'config.json'),
      JSON.stringify({ mode: 'builtin_panel', autoTrigger: false }),
      'utf8'
    );

    const env = { ...process.env };
    delete env[INTERNAL_RECURSION_ENV];
    env.PROMPT_PREDICTOR_DATA_DIR = dataDir;

    const child = spawn(process.execPath, [serverEntry, '--data-dir', dataDir], {
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true
    });

    const exitPromise = waitForExit(child, 2500);
    setTimeout(() => child.stdin?.end(), 180);
    const exitCode = await exitPromise;

    expect(exitCode).toBe(0);
  });
});
