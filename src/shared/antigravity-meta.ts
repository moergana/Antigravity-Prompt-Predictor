import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { inferAppDataDirFromTranscriptPath } from './paths.js';

const require = createRequire(import.meta.url);

interface CachedAnnotationMeta {
  sig: string;
  title: string;
  viewTimeMs: number;
  mtimeNs: bigint;
}

const pbtxtMetaCache = new Map<string, CachedAnnotationMeta>();
let sqliteSummaryCache: { sig: string; titles: Map<string, string> } | null = null;
let latestViewedScanCache: {
  scannedAt: number;
  root: string;
  value?: { conversationId: string; viewTimeMs: number; mtimeNs: bigint };
} | null = null;

const LATEST_VIEW_SCAN_TTL_MS = 450;

/**
 * Resolve the local Antigravity app data root (e.g. ~/.gemini/antigravity).
 * Supports test overrides via PROMPT_PREDICTOR_ANTIGRAVITY_DIR.
 */
export function resolveAntigravityRoot(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.PROMPT_PREDICTOR_ANTIGRAVITY_DIR?.trim();
  if (override) return override;
  const appData = env.ANTIGRAVITY_APP_DATA_DIR?.trim();
  if (appData) return appData;
  return join(homedir(), '.gemini', 'antigravity');
}

/**
 * Decode a Protobuf Text Format (prototext / .pbtxt) string literal,
 * supporting raw UTF-8 text as well as \ddd octal, \xHH hex, and \uXXXX escapes.
 */
export function unescapePbtxtString(raw: string): string {
  if (!raw || !raw.includes('\\')) return raw;
  const bytes: number[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch !== '\\' || i + 1 >= raw.length) {
      for (const b of Buffer.from(ch, 'utf8')) bytes.push(b);
      continue;
    }
    const next = raw[++i];
    if (next >= '0' && next <= '7') {
      let oct = next;
      if (i + 1 < raw.length && raw[i + 1] >= '0' && raw[i + 1] <= '7') oct += raw[++i];
      if (i + 1 < raw.length && raw[i + 1] >= '0' && raw[i + 1] <= '7') oct += raw[++i];
      bytes.push(parseInt(oct, 8) & 0xff);
    } else if ((next === 'x' || next === 'X') && i + 2 < raw.length) {
      const hex = raw.slice(i + 1, i + 3);
      if (/^[0-9a-fA-F]{2}$/.test(hex)) {
        bytes.push(parseInt(hex, 16));
        i += 2;
      } else {
        bytes.push(next.charCodeAt(0));
      }
    } else if (next === 'u' && i + 4 < raw.length) {
      const uHex = raw.slice(i + 1, i + 5);
      if (/^[0-9a-fA-F]{4}$/.test(uHex)) {
        const chDecoded = String.fromCharCode(parseInt(uHex, 16));
        for (const b of Buffer.from(chDecoded, 'utf8')) bytes.push(b);
        i += 4;
      } else {
        bytes.push(next.charCodeAt(0));
      }
    } else if (next === 'n') {
      bytes.push(0x0a);
    } else if (next === 'r') {
      bytes.push(0x0d);
    } else if (next === 't') {
      bytes.push(0x09);
    } else {
      for (const b of Buffer.from(next, 'utf8')) bytes.push(b);
    }
  }
  return Buffer.from(bytes).toString('utf8');
}

/**
 * Extract top-level `title` field from Antigravity `annotations/<conversationId>.pbtxt`.
 */
export function parseAnnotationPbtxtTitle(rawText: string): string {
  if (!rawText) return '';
  const doubleQuoted = rawText.match(/(?:^|\r?\n)\s*title\s*:\s*"((?:\\.|[^"\\])*)"/);
  if (doubleQuoted) {
    return unescapePbtxtString(doubleQuoted[1]).trim();
  }
  const singleQuoted = rawText.match(/(?:^|\r?\n)\s*title\s*:\s*'((?:\\.|[^'\\])*)'/);
  if (singleQuoted) {
    return unescapePbtxtString(singleQuoted[1]).trim();
  }
  return '';
}

/**
 * Extract `last_user_view_time` (in epoch ms) from Antigravity `annotations/<conversationId>.pbtxt`.
 */
export function parseAnnotationPbtxtLastViewTimeMs(rawText: string): number {
  if (!rawText) return 0;
  const blockMatch = rawText.match(/last_user_view_time\s*:\s*\{([^}]*)\}/);
  if (!blockMatch) return 0;
  const body = blockMatch[1];
  const secMatch = body.match(/\bseconds\s*:\s*(\d+)/);
  if (!secMatch) return 0;
  const nanoMatch = body.match(/\bnanos\s*:\s*(\d+)/);
  const seconds = Number(secMatch[1]);
  const nanos = nanoMatch ? Number(nanoMatch[1]) : 0;
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  return seconds * 1000 + (Number.isFinite(nanos) && nanos > 0 ? Math.floor(nanos / 1_000_000) : 0);
}

function readAnnotationMeta(pbtxtPath: string): CachedAnnotationMeta | undefined {
  try {
    if (!existsSync(pbtxtPath)) return undefined;
    const stat = statSync(pbtxtPath, { bigint: true });
    const sig = `${stat.mtimeNs}:${stat.size}`;
    const cached = pbtxtMetaCache.get(pbtxtPath);
    if (cached && cached.sig === sig) {
      return cached;
    }
    const raw = readFileSync(pbtxtPath, 'utf8');
    const meta: CachedAnnotationMeta = {
      sig,
      title: parseAnnotationPbtxtTitle(raw),
      viewTimeMs: parseAnnotationPbtxtLastViewTimeMs(raw),
      mtimeNs: stat.mtimeNs
    };
    pbtxtMetaCache.set(pbtxtPath, meta);
    if (pbtxtMetaCache.size > 512) {
      const oldest = pbtxtMetaCache.keys().next().value;
      if (oldest) pbtxtMetaCache.delete(oldest);
    }
    return meta;
  } catch {
    return undefined;
  }
}

function readAnnotationTitle(conversationId: string, antigravityRoot: string): string {
  const safeId = conversationId.trim();
  if (!safeId || safeId === 'default' || /[\\/\0]/.test(safeId)) return '';
  return readAnnotationMeta(join(antigravityRoot, 'annotations', `${safeId}.pbtxt`))?.title ?? '';
}

/**
 * Finds the conversation most recently viewed by the user inside Antigravity by scanning
 * `annotations/*.pbtxt` `last_user_view_time` (tie-breaking on file `mtimeNs`).
 */
export function detectLatestViewedAntigravityConversation(options?: {
  antigravityRoot?: string;
}): { conversationId: string; viewTimeMs: number; mtimeNs: bigint } | undefined {
  const root = options?.antigravityRoot ?? resolveAntigravityRoot();
  const bypassThrottle = Boolean(options?.antigravityRoot);
  if (
    !bypassThrottle &&
    latestViewedScanCache &&
    latestViewedScanCache.root === root &&
    Date.now() - latestViewedScanCache.scannedAt < LATEST_VIEW_SCAN_TTL_MS
  ) {
    return latestViewedScanCache.value;
  }

  const annotationsDir = join(root, 'annotations');
  if (!existsSync(annotationsDir)) {
    return undefined;
  }

  let best: { conversationId: string; viewTimeMs: number; mtimeNs: bigint } | undefined;
  try {
    for (const file of readdirSync(annotationsDir)) {
      if (!file.endsWith('.pbtxt')) continue;
      const conversationId = file.slice(0, -'.pbtxt'.length).trim();
      if (!conversationId || conversationId === 'default') continue;
      const meta = readAnnotationMeta(join(annotationsDir, file));
      if (!meta || meta.viewTimeMs <= 0) continue;
      if (
        !best ||
        meta.viewTimeMs > best.viewTimeMs ||
        (meta.viewTimeMs === best.viewTimeMs && meta.mtimeNs > best.mtimeNs)
      ) {
        best = { conversationId, viewTimeMs: meta.viewTimeMs, mtimeNs: meta.mtimeNs };
      }
    }
  } catch {
    return undefined;
  }

  if (!bypassThrottle) {
    latestViewedScanCache = { scannedAt: Date.now(), root, value: best };
  }
  return best;
}

/**
 * Resolves the transcript log path for a conversation under `<antigravityRoot>/brain/<id>/`.
 */
export function resolveAntigravityTranscriptPath(
  conversationId?: string,
  options?: { antigravityRoot?: string }
): string | undefined {
  const safeId = conversationId?.trim();
  if (!safeId || safeId === 'default' || /[\\/\0]/.test(safeId)) return undefined;
  const root = options?.antigravityRoot ?? resolveAntigravityRoot();
  const logsDir = join(root, 'brain', safeId, '.system_generated', 'logs');
  for (const name of ['transcript_full.jsonl', 'transcript.jsonl']) {
    const candidate = join(logsDir, name);
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

/**
 * Returns true when an Antigravity conversation no longer exists on disk
 * (its transcript, `brain/<id>`, `conversations/<id>.db/.pb`, and annotation have all gone).
 * Never returns true for synthetic non-UUID IDs without a `/brain/` transcript path.
 */
export function isAntigravityConversationDeleted(params: {
  conversationId: string;
  transcriptPath?: string;
  antigravityRoot?: string;
}): boolean {
  const id = params.conversationId.trim();
  if (!id || id === 'default' || /[\\/\0]/.test(id)) return false;

  const inferredRoot = inferAppDataDirFromTranscriptPath(params.transcriptPath);
  if (inferredRoot && existsSync(inferredRoot)) {
    if (params.transcriptPath && existsSync(params.transcriptPath)) return false;
    if (existsSync(join(inferredRoot, 'brain', id))) return false;
    if (existsSync(join(inferredRoot, 'conversations', `${id}.db`))) return false;
    if (existsSync(join(inferredRoot, 'conversations', `${id}.pb`))) return false;
    return true;
  }

  if (!UUID_RE.test(id)) return false;
  const root = params.antigravityRoot;
  if (!root) return false;
  if (!existsSync(join(root, 'conversations')) && !existsSync(join(root, 'brain'))) {
    return false;
  }
  if (params.transcriptPath && existsSync(params.transcriptPath)) return false;
  if (existsSync(join(root, 'conversations', `${id}.db`))) return false;
  if (existsSync(join(root, 'conversations', `${id}.pb`))) return false;
  if (existsSync(join(root, 'brain', id))) return false;
  if (existsSync(join(root, 'annotations', `${id}.pbtxt`))) return false;
  return true;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function readSummaryDbTitle(conversationId: string, antigravityRoot: string): string {
  const safeId = conversationId.trim().toLowerCase();
  if (!safeId || !UUID_RE.test(safeId)) return '';

  const dbPath = join(antigravityRoot, 'conversation_summaries.db');
  if (!existsSync(dbPath)) return '';

  try {
    const dbStat = statSync(dbPath);
    const walPath = `${dbPath}-wal`;
    const walSig = existsSync(walPath)
      ? (() => {
          const s = statSync(walPath);
          return `${Math.trunc(s.mtimeMs)}:${s.size}`;
        })()
      : '0';
    const sig = `${dbPath}|${Math.trunc(dbStat.mtimeMs)}:${dbStat.size}|${walSig}`;

    if (sqliteSummaryCache && sqliteSummaryCache.sig === sig) {
      return sqliteSummaryCache.titles.get(safeId) ?? '';
    }

    // Use Node 22.5+ built-in sqlite dynamically; fail softly if unavailable or busy
    const sqlite = require('node:sqlite') as {
      DatabaseSync?: new (
        filename: string,
        options?: { readOnly?: boolean }
      ) => {
        prepare: (sql: string) => { all: () => Array<{ conversation_id?: string; title?: string }> };
        close: () => void;
      };
    };
    if (typeof sqlite?.DatabaseSync !== 'function') return '';

    const db = new sqlite.DatabaseSync(dbPath, { readOnly: true });
    try {
      const rows = db.prepare('SELECT conversation_id, title FROM conversation_summaries').all();
      const map = new Map<string, string>();
      for (const row of rows) {
        const id = String(row.conversation_id ?? '').trim().toLowerCase();
        const title = String(row.title ?? '').trim();
        if (id && title) {
          map.set(id, title);
        }
      }
      sqliteSummaryCache = { sig, titles: map };
      return map.get(safeId) ?? '';
    } finally {
      try {
        db.close();
      } catch {
        // Ignore close error
      }
    }
  } catch {
    return '';
  }
}

/**
 * Look up the real Antigravity conversation title from local annotations (.pbtxt)
 * or conversation_summaries.db.
 */
export function readAntigravityConversationTitle(
  conversationId?: string,
  options?: { antigravityRoot?: string }
): string {
  if (!conversationId?.trim() || conversationId.trim() === 'default') return '';
  const root = options?.antigravityRoot ?? resolveAntigravityRoot();
  const fromAnnotation = readAnnotationTitle(conversationId, root);
  if (fromAnnotation) return fromAnnotation;
  return readSummaryDbTitle(conversationId, root);
}

/**
 * Cleanly summarize recent user input for hover preview cards.
 */
export function deriveRecentContentPreview(lastUserInput?: string, maxLen = 110): string {
  const cleaned = (lastUserInput ?? '')
    .replace(/<\/?(?:USER_REQUEST|ADDITIONAL_METADATA)[^>]*>/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen)}…` : cleaned;
}

/**
 * Derive a clean conversation display name that prioritizes the real Antigravity
 * conversation title over workspace directory or short conversation ID, never
 * substituting raw conversation text as the button title.
 */
export function resolveConversationDisplayTitle(params: {
  conversationId?: string;
  cwd?: string;
  antigravityTitle?: string;
  antigravityRoot?: string;
}): string {
  const explicit = params.antigravityTitle?.trim();
  if (explicit) return explicit;

  const detected = readAntigravityConversationTitle(params.conversationId, {
    antigravityRoot: params.antigravityRoot
  });
  if (detected) return detected;

  const cwdClean = params.cwd?.trim();
  if (cwdClean) {
    const dirName = basename(cwdClean.replace(/[\\/]+$/, ''));
    if (dirName) return dirName;
  }

  const idClean = params.conversationId?.trim();
  if (idClean && idClean !== 'default') {
    return `会话 ${idClean.slice(0, 8)}`;
  }
  return '当前会话';
}
