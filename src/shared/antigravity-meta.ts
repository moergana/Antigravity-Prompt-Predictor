import { existsSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';

const require = createRequire(import.meta.url);

interface CachedTitleEntry {
  sig: string;
  title: string;
}

const pbtxtTitleCache = new Map<string, CachedTitleEntry>();
let sqliteSummaryCache: { sig: string; titles: Map<string, string> } | null = null;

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

function readAnnotationTitle(conversationId: string, antigravityRoot: string): string {
  const safeId = conversationId.trim();
  if (!safeId || safeId === 'default' || /[\\/\0]/.test(safeId)) return '';

  const pbtxtPath = join(antigravityRoot, 'annotations', `${safeId}.pbtxt`);
  try {
    if (!existsSync(pbtxtPath)) return '';
    const stat = statSync(pbtxtPath);
    const sig = `${Math.trunc(stat.mtimeMs)}:${stat.size}`;
    const cached = pbtxtTitleCache.get(pbtxtPath);
    if (cached && cached.sig === sig) {
      return cached.title;
    }
    const title = parseAnnotationPbtxtTitle(readFileSync(pbtxtPath, 'utf8'));
    pbtxtTitleCache.set(pbtxtPath, { sig, title });
    if (pbtxtTitleCache.size > 256) {
      const oldest = pbtxtTitleCache.keys().next().value;
      if (oldest) pbtxtTitleCache.delete(oldest);
    }
    return title;
  } catch {
    return '';
  }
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
