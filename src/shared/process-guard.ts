import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

export const INTERNAL_RECURSION_ENV = 'AGY_PROMPT_PREDICTOR_INTERNAL';

const AGY_BINARY_RE = /(?:^|[\s/\\"'])(?:agy|antigravity-cli)(?:\.exe)?(?:["'\s]|$)/i;
const INTERACTIVE_OR_DAEMON_FLAG_RE = /(?:^|\s)(?:--hub\b|remote-control\b|agentview\b)/i;
const HEADLESS_FLAG_RE =
  /(?:^|\s)(?:-p\b|--print\b|--prompt\b|--print-timeout\b|--input-format\b|--output-format\b)/;
const SHELL_WRAPPER_RE =
  /(?:^|[\s/\\"'])(?:cmd|powershell|pwsh|sh|bash|zsh|dash|env|node)(?:\.exe)?(?:["'\s]|$)/i;

/**
 * Checks whether a given PID still corresponds to a live OS process.
 */
export function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 1) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException)?.code === 'EPERM';
  }
}

/**
 * Returns true when a command line belongs to a headless `agy` / `antigravity-cli`
 * invocation (print mode or NDJSON stream-json worker), excluding interactive UI/hub daemons.
 */
export function isHeadlessAgyCommandLine(cmdLine: string): boolean {
  const cmd = cmdLine.trim();
  if (!cmd) return false;
  if (!AGY_BINARY_RE.test(cmd)) return false;
  if (INTERACTIVE_OR_DAEMON_FLAG_RE.test(cmd)) return false;
  return HEADLESS_FLAG_RE.test(cmd);
}

function execFileStdout(
  file: string,
  args: string[],
  timeoutMs: number
): Promise<string> {
  return new Promise((resolve) => {
    try {
      execFile(
        file,
        args,
        {
          encoding: 'utf8',
          timeout: timeoutMs,
          windowsHide: true,
          maxBuffer: 512 * 1024
        },
        (err, stdout) => {
          if (err) {
            resolve('');
            return;
          }
          resolve(String(stdout ?? '').trim());
        }
      );
    } catch {
      resolve('');
    }
  });
}

function parseLinuxStatParentPid(statText: string): number {
  const rp = statText.lastIndexOf(')');
  if (rp < 0) return 0;
  const fields = statText
    .slice(rp + 1)
    .trim()
    .split(/\s+/);
  // Field after closing ')' are: state (0), ppid (1)
  const ppid = Number(fields[1]);
  return Number.isInteger(ppid) && ppid > 1 ? ppid : 0;
}

/**
 * Reads the command line of the immediate parent process (and grandparent when
 * wrapped by a shell or shim), failing softly with an empty array on any error.
 */
export async function readAncestorCommandLines(ppid = process.ppid): Promise<string[]> {
  if (!Number.isInteger(ppid) || ppid <= 1) {
    return [];
  }

  try {
    if (process.platform === 'linux' && existsSync('/proc')) {
      const cmds: string[] = [];
      let parentCmd = '';
      const parentCmdPath = `/proc/${ppid}/cmdline`;
      if (existsSync(parentCmdPath)) {
        parentCmd = readFileSync(parentCmdPath, 'utf8').replace(/\0+/g, ' ').trim();
        if (parentCmd) cmds.push(parentCmd);
      }

      if (
        !isHeadlessAgyCommandLine(parentCmd) &&
        (!parentCmd || SHELL_WRAPPER_RE.test(parentCmd))
      ) {
        const statPath = `/proc/${ppid}/stat`;
        if (existsSync(statPath)) {
          const grandPid = parseLinuxStatParentPid(readFileSync(statPath, 'utf8'));
          const grandCmdPath = grandPid > 1 ? `/proc/${grandPid}/cmdline` : '';
          if (grandCmdPath && existsSync(grandCmdPath)) {
            const grandCmd = readFileSync(grandCmdPath, 'utf8').replace(/\0+/g, ' ').trim();
            if (grandCmd) cmds.push(grandCmd);
          }
        }
      }
      return cmds;
    }

    if (process.platform === 'win32') {
      const psScript =
        `$p = Get-CimInstance Win32_Process -Filter 'ProcessId=${ppid}'; ` +
        `if ($p) { $out = @(); if ($p.CommandLine) { $out += [string]$p.CommandLine }; ` +
        `if ($p.ParentProcessId -gt 1) { $g = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $p.ParentProcessId); ` +
        `if ($g -and $g.CommandLine) { $out += [string]$g.CommandLine } }; ` +
        `if ($out.Count -gt 0) { $out | ConvertTo-Json -Compress } }`;
      const raw = await execFileStdout(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', psScript],
        1500
      );
      if (!raw) return [];
      const parsed = JSON.parse(raw) as unknown;
      return (Array.isArray(parsed) ? parsed : [parsed])
        .map((item) => String(item ?? '').trim())
        .filter(Boolean);
    }

    // macOS / other POSIX fallback via `ps`
    const cmds: string[] = [];
    const first = await execFileStdout('ps', ['-o', 'ppid=,command=', '-p', String(ppid)], 1200);
    if (!first) return [];
    const match = first.match(/^\s*(\d+)\s+(.+)$/);
    if (!match) {
      cmds.push(first);
      return cmds;
    }
    const grandPid = Number(match[1]);
    const parentCmd = match[2].trim();
    if (parentCmd) cmds.push(parentCmd);
    if (
      grandPid > 1 &&
      !isHeadlessAgyCommandLine(parentCmd) &&
      (!parentCmd || SHELL_WRAPPER_RE.test(parentCmd))
    ) {
      const grandCmd = await execFileStdout('ps', ['-o', 'command=', '-p', String(grandPid)], 1200);
      if (grandCmd) cmds.push(grandCmd);
    }
    return cmds;
  } catch {
    return [];
  }
}

/**
 * Determines whether the MCP server was spawned inside an internal worker or
 * headless `agy` CLI session and must stay in passive (0-tool, 0-timer) mode
 * to prevent recursive process spawning.
 */
export async function shouldRunMcpInPassiveMode(
  env: NodeJS.ProcessEnv = process.env,
  ppid = process.ppid
): Promise<boolean> {
  if (env[INTERNAL_RECURSION_ENV] === '1') {
    return true;
  }
  const ancestors = await readAncestorCommandLines(ppid);
  return ancestors.some(isHeadlessAgyCommandLine);
}
