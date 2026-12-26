import { execFile, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { INTERNAL_RECURSION_ENV } from '../shared/process-guard.js';
import type {
  AgyEnvironmentStatus,
  ConversationMessage,
  PluginConfig,
  ProviderResult,
  SubscriptionModelInfo
} from '../shared/types.js';
import {
  buildPredictionPrompts,
  extractSuggestionsFromStructured,
  parseSuggestionsFromText,
  PREDICTION_JSON_SCHEMA
} from './prompt-template.js';

export { INTERNAL_RECURSION_ENV } from '../shared/process-guard.js';

const MAX_TURNS_PER_WORKER = 12;
const WORKER_IDLE_TIMEOUT_MS = 3 * 60 * 1000;
const WORKER_INIT_TIMEOUT_MS = 20_000;
const WORKER_GRACEFUL_SHUTDOWN_MS = 800;
const TEMP_DIR_PREFIXES = ['agy-pp-worker-', 'agy-pp-oneshot-'];

const activeChildProcesses = new Set<ChildProcess>();
const activeTempDirs = new Set<string>();

function removeTempDirSync(dir: string): void {
  if (!dir) return;
  activeTempDirs.delete(dir);
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 60 });
  } catch {
    // Best-effort cleanup; stale dirs are also swept on startup
  }
}

function terminateProcessTreeSync(child: ChildProcess): void {
  const pid = child.pid;
  if (typeof pid !== 'number' || pid <= 0) return;
  if (process.platform === 'win32') {
    if (child.exitCode === null) {
      // Run taskkill /T /F synchronously before the parent exits so child trees cannot orphan
      try {
        spawnSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], {
          windowsHide: true,
          stdio: 'ignore',
          timeout: 3_000
        });
      } catch {
        try {
          child.kill('SIGKILL');
        } catch {
          // Ignore already-exited process
        }
      }
    }
    return;
  }
  if (child.exitCode !== null) return;
  try {
    child.kill('SIGKILL');
  } catch {
    try {
      child.kill();
    } catch {
      // Ignore already-exited process
    }
  }
}

function terminateProcessTreeAsync(child: ChildProcess): Promise<void> {
  const pid = child.pid;
  if (typeof pid !== 'number' || pid <= 0 || child.exitCode !== null) {
    return Promise.resolve();
  }
  if (process.platform === 'win32') {
    return new Promise((resolve) => {
      try {
        execFile(
          'taskkill.exe',
          ['/PID', String(pid), '/T', '/F'],
          { windowsHide: true, timeout: 3_000 },
          () => resolve()
        );
      } catch {
        try {
          child.kill('SIGKILL');
        } catch {
          // Ignore already-exited process
        }
        resolve();
      }
    });
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(fallbackTimer);
      resolve();
    };
    const fallbackTimer = setTimeout(finish, 1_000);
    fallbackTimer.unref?.();
    child.once('exit', finish);
    try {
      child.kill('SIGKILL');
    } catch {
      finish();
    }
  });
}

/**
 * Sweeps orphaned `agy-pp-worker-*` / `agy-pp-oneshot-*` temp directories left
 * behind by crashed or terminated runs while preserving any currently active dirs.
 */
export function sweepStaleAgyTempDirs(maxAgeMs = 30 * 60 * 1000): number {
  let removed = 0;
  let entries;
  try {
    entries = readdirSync(tmpdir(), { withFileTypes: true });
  } catch {
    return 0;
  }
  const now = Date.now();
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (!TEMP_DIR_PREFIXES.some((prefix) => entry.name.startsWith(prefix))) continue;
    const fullPath = join(tmpdir(), entry.name);
    if (activeTempDirs.has(fullPath)) continue;
    try {
      const stat = statSync(fullPath);
      if (now - stat.mtimeMs < maxAgeMs) continue;
      rmSync(fullPath, { recursive: true, force: true, maxRetries: 2, retryDelay: 40 });
      removed += 1;
    } catch {
      // Ignore dirs still locked by another running process
    }
  }
  return removed;
}

interface ExecResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  timedOut: boolean;
}

interface StreamResultEvent {
  event?: string;
  result?: {
    status?: string;
    response?: string;
    error?: string;
    structured_output?: unknown;
  };
}

interface QueuedTurn {
  prompt: string;
  timeoutMs: number;
  signal?: AbortSignal;
  resolve: (responseText: string) => void;
  reject: (err: Error) => void;
  onAbort?: () => void;
}

let cachedAgyExecutable: string | undefined;

function runCommand(
  executable: string,
  args: string[],
  timeoutMs: number,
  signal?: AbortSignal,
  cwd?: string
): Promise<ExecResult> {
  if (signal?.aborted) {
    return Promise.resolve({ stdout: '', stderr: '', exitCode: 1, timedOut: false });
  }

  return new Promise((resolve) => {
    let timedOut = false;
    let killPromise: Promise<void> | null = null;

    const triggerTreeKill = () => {
      if (!killPromise) {
        killPromise = terminateProcessTreeAsync(child);
      }
      return killPromise;
    };

    const child = execFile(
      executable,
      args,
      {
        cwd,
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true,
        env: {
          ...process.env,
          [INTERNAL_RECURSION_ENV]: '1'
        }
      },
      (error, stdout, stderr) => {
        clearTimeout(timeoutTimer);
        if (signal && onAbort) {
          signal.removeEventListener('abort', onAbort);
        }
        activeChildProcesses.delete(child);
        const err = error as (NodeJS.ErrnoException & { killed?: boolean; code?: number | string }) | null;
        const exitCode = typeof err?.code === 'number' ? err.code : error ? 1 : 0;
        const finalize = () => {
          resolve({
            stdout: stdout ?? '',
            stderr: stderr ?? '',
            exitCode,
            timedOut
          });
        };
        if (killPromise) {
          void killPromise.finally(finalize);
        } else {
          finalize();
        }
      }
    );

    activeChildProcesses.add(child);

    const timeoutTimer = setTimeout(() => {
      timedOut = true;
      void triggerTreeKill();
    }, timeoutMs);
    timeoutTimer.unref?.();

    const onAbort = signal
      ? () => {
          void triggerTreeKill();
        }
      : undefined;
    if (signal && onAbort) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    // Ensure child does not keep stdin open waiting for interactive input
    child.stdin?.end();
  });
}

/**
 * Locates the `agy` CLI executable on PATH or common platform install directories.
 * Caches the resolved path to avoid repeated `where.exe` / `which` spawns on every prediction.
 */
export async function findAgyExecutable(forceRefresh = false): Promise<string | undefined> {
  if (!forceRefresh && cachedAgyExecutable && existsSync(cachedAgyExecutable)) {
    return cachedAgyExecutable;
  }

  const candidates: string[] = [];

  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA;
    if (localAppData) {
      candidates.push(join(localAppData, 'agy', 'bin', 'agy.exe'));
      candidates.push(join(localAppData, 'Programs', 'agy', 'agy.exe'));
    }
    candidates.push(join(homedir(), '.local', 'bin', 'agy.exe'));
  } else {
    candidates.push(join(homedir(), '.local', 'bin', 'agy'));
    candidates.push('/usr/local/bin/agy');
    candidates.push('/opt/homebrew/bin/agy');
  }

  // First check PATH via system locator
  const locator = process.platform === 'win32' ? 'where.exe' : 'which';
  const located = await runCommand(locator, ['agy'], 3_000);
  if (located.exitCode === 0 && located.stdout.trim()) {
    const firstPath = located.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.length > 0 && existsSync(line));
    if (firstPath) {
      cachedAgyExecutable = firstPath;
      return firstPath;
    }
  }

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      cachedAgyExecutable = candidate;
      return candidate;
    }
  }

  cachedAgyExecutable = undefined;
  return undefined;
}

/**
 * Parses `agy models` stdout lines such as:
 *   gemini-4-hydrogen-low\tGemini Hydrogen (Low)
 */
export function parseAgyModelsOutput(output: string): SubscriptionModelInfo[] {
  const models: SubscriptionModelInfo[] = [];
  const seen = new Set<string>();

  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^fetching\b/i.test(line) || /^model\b/i.test(line) || line.startsWith('-')) {
      continue;
    }

    let id = '';
    let label = '';
    if (line.includes('\t')) {
      const [left, ...rest] = line.split('\t');
      id = left.trim();
      label = rest.join(' ').trim();
    } else {
      const match = line.match(/^([a-z0-9._-]+)\s{2,}(.+)$/i);
      if (!match) continue;
      id = match[1].trim();
      label = match[2].trim();
    }

    if (!id || !/^[a-z0-9._-]+$/i.test(id) || seen.has(id)) {
      continue;
    }
    seen.add(id);
    models.push({ id, label: label || id });
  }

  return models;
}

/**
 * Resolves the effective subscription model from the fetched `agy models` list.
 * - Returns empty model when no models were fetched (caller must surface an error).
 * - Preserves `configuredModel` if it is present in the fetched list.
 * - Otherwise falls back to the first model in `models` so deprecated/unset defaults recover cleanly.
 */
export function resolveSubscriptionModel(
  configuredModel: string,
  models: SubscriptionModelInfo[]
): { model: string; autoSelected: boolean } {
  if (models.length === 0) {
    return { model: '', autoSelected: false };
  }
  const trimmed = configuredModel.trim();
  if (trimmed && models.some((m) => m.id === trimmed)) {
    return { model: trimmed, autoSelected: false };
  }
  return { model: models[0].id, autoSelected: true };
}

/**
 * Two-stage preflight check for Mode 2 (subscription via `agy` CLI):
 *   1. Verify `agy` binary is installed.
 *   2. Probe `agy models` to verify login/authentication and fetch selectable models.
 */
export async function checkAgyEnvironment(): Promise<AgyEnvironmentStatus> {
  const checkedAt = new Date().toISOString();
  const executablePath = await findAgyExecutable(true);

  if (!executablePath) {
    return {
      installed: false,
      authenticated: false,
      message:
        '未检测到本机安装的 Antigravity CLI (agy)。请先安装 agy，或一键切换至「主对话生成」或「自定义外部 API」。',
      checkedAt,
      models: []
    };
  }

  const probe = await runCommand(executablePath, ['models'], 12_000);
  const combined = `${probe.stdout}\n${probe.stderr}`.trim();
  const models = parseAgyModelsOutput(probe.stdout);

  if (probe.exitCode === 0 && models.length > 0) {
    return {
      installed: true,
      authenticated: true,
      executablePath,
      message: `已检测到 agy CLI 并通过账号鉴权（共 ${models.length} 个可用模型）。`,
      checkedAt,
      models
    };
  }

  if (probe.exitCode === 0 && models.length === 0) {
    return {
      installed: true,
      authenticated: false,
      executablePath,
      message:
        '已检测到 agy CLI，但未获取到任何可用模型列表（返回为空或格式无法解析），请检查账号状态或点击重试。',
      checkedAt,
      models: []
    };
  }

  const authHint = /auth|login|sign\s*in|credential|unauthorized/i.test(combined);
  return {
    installed: true,
    authenticated: false,
    executablePath,
    message: authHint
      ? '已检测到 agy CLI，但尚未登录账号。请在终端运行一次 `agy` 完成登录，或切换到其他模式。'
      : `已检测到 agy CLI，但获取模型列表失败：${combined.slice(0, 220) || '未知错误'}`,
    checkedAt,
    models: []
  };
}

/**
 * Persistent warm `agy --input-format stream-json --output-format stream-json`
 * worker that keeps one initialized CLI session alive in an isolated empty temp
 * directory, eliminating ~6-12s of per-call cold startup and maximizing prompt cache reuse.
 */
export class AgyStreamWorker {
  readonly modelId: string;
  private readonly executablePath: string;
  private child: ChildProcess | null = null;
  private tempCwd = '';
  private stdoutBuffer = '';
  private stderrTail = '';
  private readyPromise: Promise<void> | null = null;
  private resolveReady: (() => void) | null = null;
  private rejectReady: ((err: Error) => void) | null = null;
  private activeTurn: QueuedTurn | null = null;
  private activeTurnTimer: ReturnType<typeof setTimeout> | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private queue: QueuedTurn[] = [];
  private turnsCompleted = 0;
  private disposed = false;

  constructor(executablePath: string, modelId: string) {
    this.executablePath = executablePath;
    this.modelId = modelId;
  }

  get isAlive(): boolean {
    return !this.disposed && this.child !== null && this.child.exitCode === null;
  }

  get needsRecycle(): boolean {
    return this.turnsCompleted >= MAX_TURNS_PER_WORKER;
  }

  /**
   * Starts the background CLI process and resolves once `{"event":"init"}` arrives.
   */
  ensureStarted(): Promise<void> {
    if (this.disposed) {
      return Promise.reject(new Error('agy stream worker has been disposed'));
    }
    if (this.readyPromise) {
      return this.readyPromise;
    }

    this.tempCwd = mkdtempSync(join(tmpdir(), 'agy-pp-worker-'));
    activeTempDirs.add(this.tempCwd);
    const child = spawn(
      this.executablePath,
      [
        '--model',
        this.modelId,
        '--disable-slash-commands',
        '--input-format',
        'stream-json',
        '--output-format',
        'stream-json'
      ],
      {
        cwd: this.tempCwd,
        windowsHide: true,
        env: {
          ...process.env,
          [INTERNAL_RECURSION_ENV]: '1'
        }
      }
    );
    this.child = child;
    activeChildProcesses.add(child);
    this.stdoutBuffer = '';
    this.stderrTail = '';

    this.readyPromise = new Promise<void>((resolve, reject) => {
      const initTimer = setTimeout(() => {
        const err = new Error('agy 常驻工作进程初始化超时');
        this.dispose(err);
      }, WORKER_INIT_TIMEOUT_MS);
      initTimer.unref?.();

      this.resolveReady = () => {
        clearTimeout(initTimer);
        this.resolveReady = null;
        this.rejectReady = null;
        this.resetIdleTimer();
        resolve();
      };
      this.rejectReady = (err: Error) => {
        clearTimeout(initTimer);
        this.resolveReady = null;
        this.rejectReady = null;
        reject(err);
      };
    });

    child.stdout?.on('data', (chunk: Buffer) => {
      this.handleStdoutChunk(chunk.toString('utf8'));
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      this.stderrTail = `${this.stderrTail}${chunk.toString('utf8')}`.slice(-1000);
    });

    child.on('error', (err) => {
      this.dispose(new Error(`agy 常驻工作进程启动失败：${err.message}`));
    });

    child.on('exit', (code) => {
      activeChildProcesses.delete(child);
      if (!this.disposed) {
        const detail = this.stderrTail.trim().slice(0, 260);
        const err = new Error(
          detail
            ? `agy 常驻工作进程意外退出（退出码 ${code ?? 'unknown'}）：${detail}`
            : `agy 常驻工作进程意外退出（退出码 ${code ?? 'unknown'}）`
        );
        this.dispose(err);
      }
    });

    return this.readyPromise;
  }

  /**
   * Queues a single independent prediction prompt onto the persistent stream worker.
   */
  runTurn(prompt: string, timeoutMs: number, signal?: AbortSignal): Promise<string> {
    if (signal?.aborted) {
      return Promise.reject(new Error('预测请求已被新一轮对话取消。'));
    }

    return new Promise<string>((resolve, reject) => {
      const item: QueuedTurn = {
        prompt,
        timeoutMs,
        signal,
        resolve,
        reject
      };

      if (signal) {
        const onAbort = () => {
          const abortErr = new Error('预测请求已被新一轮对话取消。');
          const queuedIdx = this.queue.indexOf(item);
          if (queuedIdx !== -1) {
            this.queue.splice(queuedIdx, 1);
            item.reject(abortErr);
            return;
          }
          if (this.activeTurn === item) {
            // Recycle the worker when an in-flight turn is aborted so stdout framing never desyncs
            this.activeTurn = null;
            this.clearActiveTurnTimer();
            item.reject(abortErr);
            this.dispose(abortErr, true);
          }
        };
        item.onAbort = onAbort;
        signal.addEventListener('abort', onAbort, { once: true });
      }

      this.queue.push(item);
      void this.pumpQueue();
    });
  }

  private async pumpQueue(): Promise<void> {
    if (this.disposed || this.activeTurn || this.queue.length === 0) {
      return;
    }

    this.clearIdleTimer();

    try {
      await this.ensureStarted();
    } catch (err) {
      const failure = err instanceof Error ? err : new Error(String(err));
      this.failAllPending(failure);
      return;
    }

    if (this.disposed || this.activeTurn || this.queue.length === 0) {
      return;
    }

    const next = this.queue.shift();
    if (!next) return;
    if (next.signal?.aborted) {
      next.reject(new Error('预测请求已被新一轮对话取消。'));
      void this.pumpQueue();
      return;
    }

    this.activeTurn = next;
    this.activeTurnTimer = setTimeout(() => {
      if (this.activeTurn === next) {
        const timeoutErr = new Error(
          `agy CLI 预测超时（>${Math.round(next.timeoutMs / 1000)}s）。`
        );
        this.detachTurnAbort(next);
        this.activeTurn = null;
        this.clearActiveTurnTimer();
        next.reject(timeoutErr);
        this.dispose(timeoutErr, true);
      }
    }, next.timeoutMs);
    this.activeTurnTimer.unref?.();

    const message = `${JSON.stringify({
      event: 'user',
      message: { content: next.prompt }
    })}\n`;

    try {
      if (!this.child?.stdin || this.child.stdin.destroyed) {
        throw new Error('agy 常驻工作进程输入流已关闭');
      }
      this.child.stdin.write(message);
    } catch (err) {
      const writeErr = err instanceof Error ? err : new Error(String(err));
      this.detachTurnAbort(next);
      this.activeTurn = null;
      this.clearActiveTurnTimer();
      next.reject(writeErr);
      this.dispose(writeErr);
    }
  }

  private handleStdoutChunk(chunk: string): void {
    this.stdoutBuffer += chunk;
    const lines = this.stdoutBuffer.split(/\r?\n/);
    this.stdoutBuffer = lines.pop() ?? '';

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let parsed: StreamResultEvent;
      try {
        parsed = JSON.parse(trimmed) as StreamResultEvent;
      } catch {
        continue;
      }

      if (parsed.event === 'init') {
        this.resolveReady?.();
        continue;
      }

      if (parsed.event === 'result') {
        const current = this.activeTurn;
        if (!current) continue;

        this.detachTurnAbort(current);
        this.activeTurn = null;
        this.clearActiveTurnTimer();

        const res = parsed.result;
        if (res?.status && res.status !== 'SUCCESS') {
          const detail = (res.error || this.stderrTail).trim().slice(0, 320);
          if (/auth|login|sign\s*in/i.test(detail)) {
            current.reject(
              new Error('agy CLI 尚未登录，请先在终端运行 `agy` 完成账号登录，或切换至其他模式。')
            );
          } else {
            current.reject(new Error(`agy CLI 执行失败（${res.status}）：${detail || '未知错误'}`));
          }
          // Recycle after an error turn to ensure clean state
          this.dispose(new Error('worker recycled after error'));
          return;
        }

        this.turnsCompleted += 1;
        current.resolve(res?.response ?? '');

        if (this.turnsCompleted >= MAX_TURNS_PER_WORKER && this.queue.length === 0) {
          this.dispose();
          return;
        }

        if (this.queue.length > 0) {
          void this.pumpQueue();
        } else {
          this.resetIdleTimer();
        }
      }
    }
  }

  private detachTurnAbort(turn: QueuedTurn): void {
    if (turn.signal && turn.onAbort) {
      turn.signal.removeEventListener('abort', turn.onAbort);
    }
  }

  private clearActiveTurnTimer(): void {
    if (this.activeTurnTimer) {
      clearTimeout(this.activeTurnTimer);
      this.activeTurnTimer = null;
    }
  }

  private clearIdleTimer(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private resetIdleTimer(): void {
    this.clearIdleTimer();
    if (this.disposed) return;
    this.idleTimer = setTimeout(() => {
      if (!this.activeTurn && this.queue.length === 0) {
        this.dispose();
      }
    }, WORKER_IDLE_TIMEOUT_MS);
    this.idleTimer.unref?.();
  }

  private failAllPending(error: Error): void {
    if (this.activeTurn) {
      const turn = this.activeTurn;
      this.activeTurn = null;
      this.detachTurnAbort(turn);
      turn.reject(error);
    }
    while (this.queue.length > 0) {
      const turn = this.queue.shift();
      if (!turn) continue;
      this.detachTurnAbort(turn);
      turn.reject(error);
    }
  }

  dispose(reason?: Error, forceImmediate = false): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearActiveTurnTimer();
    this.clearIdleTimer();

    const err = reason ?? new Error('agy 常驻工作进程已关闭');
    this.rejectReady?.(err);
    this.failAllPending(err);

    const child = this.child;
    this.child = null;
    const dir = this.tempCwd;
    this.tempCwd = '';

    if (forceImmediate) {
      if (child && child.exitCode === null) {
        terminateProcessTreeSync(child);
        activeChildProcesses.delete(child);
      }
      try {
        child?.stdin?.end();
      } catch {
        // Ignore pipe close errors
      }
      if (dir) {
        removeTempDirSync(dir);
      }
      return;
    }

    if (child && child.exitCode === null) {
      if (process.platform === 'win32') {
        // Terminate the full tree BEFORE closing stdin so taskkill /T can still walk children
        void terminateProcessTreeAsync(child).finally(() => {
          activeChildProcesses.delete(child);
          try {
            child.stdin?.end();
          } catch {
            // Ignore pipe close errors
          }
          if (dir) {
            removeTempDirSync(dir);
          }
        });
      } else {
        try {
          child.stdin?.end();
        } catch {
          // Ignore pipe close errors
        }
        const killTimer = setTimeout(() => {
          void terminateProcessTreeAsync(child);
        }, WORKER_GRACEFUL_SHUTDOWN_MS);
        killTimer.unref?.();
        child.once('exit', () => {
          clearTimeout(killTimer);
          activeChildProcesses.delete(child);
          if (dir) {
            removeTempDirSync(dir);
          }
        });
      }
    } else {
      if (child) {
        activeChildProcesses.delete(child);
        try {
          child.stdin?.end();
        } catch {
          // Ignore pipe close errors
        }
      }
      if (dir) {
        removeTempDirSync(dir);
      }
    }
  }
}

let activeWorker: AgyStreamWorker | null = null;
let exitHookRegistered = false;

function cleanupAllAgyResourcesSync(): void {
  if (activeWorker) {
    const worker = activeWorker;
    activeWorker = null;
    worker.dispose(undefined, true);
  }
  for (const child of Array.from(activeChildProcesses)) {
    activeChildProcesses.delete(child);
    terminateProcessTreeSync(child);
  }
  for (const dir of Array.from(activeTempDirs)) {
    removeTempDirSync(dir);
  }
}

function registerProcessExitCleanup(): void {
  if (exitHookRegistered) return;
  exitHookRegistered = true;
  process.once('exit', () => {
    cleanupAllAgyResourcesSync();
  });
}

export function hasActiveAgyWorker(): boolean {
  return Boolean(activeWorker && activeWorker.isAlive);
}

function getOrCreateWorker(executablePath: string, modelId: string): AgyStreamWorker {
  registerProcessExitCleanup();
  if (activeWorker && activeWorker.modelId === modelId && activeWorker.isAlive && !activeWorker.needsRecycle) {
    return activeWorker;
  }
  if (activeWorker) {
    activeWorker.dispose();
    activeWorker = null;
  }
  const worker = new AgyStreamWorker(executablePath, modelId);
  activeWorker = worker;
  return worker;
}

/**
 * Pre-warms a persistent `agy` stream-json worker in the background so the very
 * first prediction turn skips CLI startup overhead.
 */
export async function warmupAgyWorker(modelId: string): Promise<void> {
  const trimmed = modelId.trim();
  if (!trimmed) return;
  const executablePath = await findAgyExecutable();
  if (!executablePath) return;

  const worker = getOrCreateWorker(executablePath, trimmed);
  try {
    await worker.ensureStarted();
  } catch {
    if (activeWorker === worker) {
      activeWorker = null;
    }
  }
}

/**
 * Cleanly terminates the persistent `agy` worker (e.g. on server shutdown or mode change).
 */
export function disposeAgyWorker(forceImmediate = false): void {
  if (forceImmediate) {
    cleanupAllAgyResourcesSync();
    return;
  }
  if (activeWorker) {
    activeWorker.dispose(undefined, false);
    activeWorker = null;
  }
}

async function runOneShotAgyCli(
  executablePath: string,
  modelId: string,
  combinedPrompt: string,
  config: PluginConfig,
  signal?: AbortSignal
): Promise<ReturnType<typeof parseSuggestionsFromText>> {
  const tempCwd = mkdtempSync(join(tmpdir(), 'agy-pp-oneshot-'));
  activeTempDirs.add(tempCwd);
  try {
    const args = [
      '-p',
      combinedPrompt,
      '--model',
      modelId,
      '--disable-slash-commands',
      '--output-format',
      'json',
      '--json-schema',
      JSON.stringify(PREDICTION_JSON_SCHEMA)
    ];

    const result = await runCommand(
      executablePath,
      args,
      config.subscription.timeoutMs,
      signal,
      tempCwd
    );

    if (signal?.aborted) {
      throw new Error('预测请求已被新一轮对话取消。');
    }
    if (result.timedOut) {
      throw new Error(`agy CLI 预测超时（>${Math.round(config.subscription.timeoutMs / 1000)}s）。`);
    }
    if (result.exitCode !== 0) {
      const detail = (result.stderr || result.stdout).trim().slice(0, 320);
      if (/auth|login|sign\s*in/i.test(detail)) {
        throw new Error('agy CLI 尚未登录，请先在终端运行 `agy` 完成账号登录，或切换至其他模式。');
      }
      throw new Error(`agy CLI 执行失败（退出码 ${result.exitCode}）：${detail || '无错误输出'}`);
    }

    try {
      const envelope = JSON.parse(result.stdout) as {
        structured_output?: unknown;
        response?: string;
      };
      const structured = extractSuggestionsFromStructured(
        envelope.structured_output,
        config.suggestionCount
      );
      if (structured.length > 0) return structured;
      if (typeof envelope.response === 'string') {
        return parseSuggestionsFromText(envelope.response, config.suggestionCount);
      }
    } catch {
      return parseSuggestionsFromText(result.stdout, config.suggestionCount);
    }
    return [];
  } finally {
    removeTempDirSync(tempCwd);
  }
}

export async function predictWithAgyCli(
  messages: ConversationMessage[],
  config: PluginConfig,
  signal?: AbortSignal
): Promise<ProviderResult> {
  const startedAt = Date.now();
  const executablePath = await findAgyExecutable();
  if (!executablePath) {
    throw new Error(
      '未检测到本机安装的 agy CLI。请先安装 Antigravity CLI，或在设置中切换至「主对话生成」或「自定义外部 API」。'
    );
  }

  const modelId = config.subscription.model.trim();
  if (!modelId) {
    throw new Error(
      '未能获取到可用的订阅模型列表，无法确定预测模型。请先刷新模型列表检查 agy 登录状态，或切换至「主对话生成」/「自定义外部 API」。'
    );
  }

  const { systemPrompt, userPrompt } = buildPredictionPrompts(messages, config);
  const streamPrompt = [
    'IMPORTANT: Treat this message as a completely fresh, standalone request. Ignore any previous turns in this worker session. Do NOT invoke any tools.',
    '',
    systemPrompt,
    '',
    userPrompt
  ]
    .join('\n')
    .slice(0, 14_000);

  let suggestions: ReturnType<typeof parseSuggestionsFromText> = [];
  let workerError: Error | undefined;

  // Primary fast path: persistent warm `agy --input-format stream-json` worker
  try {
    const worker = getOrCreateWorker(executablePath, modelId);
    const responseText = await worker.runTurn(streamPrompt, config.subscription.timeoutMs, signal);
    suggestions = parseSuggestionsFromText(responseText, config.suggestionCount);

    // If worker hit its turn cap and recycled itself cleanly, let the next prediction spawn lazily
    if (worker.needsRecycle && activeWorker === worker) {
      activeWorker = null;
    }
  } catch (err) {
    if (signal?.aborted) {
      throw new Error('预测请求已被新一轮对话取消。');
    }
    workerError = err instanceof Error ? err : new Error(String(err));
    if (/尚未登录|auth|login/i.test(workerError.message)) {
      throw workerError;
    }
  }

  // Fallback path: one-shot `agy -p` if persistent worker failed or returned unparseable output
  if (suggestions.length === 0 && !signal?.aborted) {
    const combinedPrompt = `${systemPrompt}\n\n${userPrompt}`.slice(0, 14_000);
    suggestions = await runOneShotAgyCli(
      executablePath,
      modelId,
      combinedPrompt,
      config,
      signal
    );
  }

  if (suggestions.length === 0) {
    throw (
      workerError ??
      new Error('agy CLI 返回结果中未能解析出有效预测建议，请尝试更换模型或重试。')
    );
  }

  return {
    suggestions,
    modelUsed: modelId,
    latencyMs: Date.now() - startedAt
  };
}
