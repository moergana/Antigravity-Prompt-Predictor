import { existsSync, readFileSync } from 'node:fs';
import type { ConversationMessage } from './types.js';

interface TranscriptEntry {
  type?: string;
  source?: string;
  role?: string;
  content?: unknown;
  tool_calls?: Array<{ name?: string; args?: Record<string, unknown> }>;
}

/**
 * Strips Antigravity runtime metadata wrappers from USER_INPUT entries,
 * preserving only the human's actual prompt text (and any quoted blocks).
 */
export function cleanUserContent(raw: string): string {
  let text = raw;
  const userRequestMatch = text.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/i);
  if (userRequestMatch) {
    text = userRequestMatch[1];
  } else {
    text = text
      .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, '')
      .replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/gi, '');
  }
  return text.trim();
}

function extractTextContent(content: unknown): string {
  if (typeof content === 'string') return content.trim();
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part === 'object' && 'text' in part && typeof part.text === 'string') {
          return part.text;
        }
        return '';
      })
      .filter(Boolean)
      .join('\n')
      .trim();
  }
  return '';
}

function truncateText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const head = Math.floor(maxChars * 0.65);
  const tail = Math.max(0, maxChars - head - 20);
  return `${text.slice(0, head)}\n...[truncated]...\n${text.slice(text.length - tail)}`;
}

function parseTranscriptEntries(transcriptPath: string): TranscriptEntry[] {
  if (!transcriptPath || !existsSync(transcriptPath)) {
    return [];
  }
  let raw: string;
  try {
    raw = readFileSync(transcriptPath, 'utf8');
  } catch {
    return [];
  }
  const entries: TranscriptEntry[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      entries.push(JSON.parse(trimmed) as TranscriptEntry);
    } catch {
      // Skip partially flushed or malformed lines gracefully
    }
  }
  return entries;
}

/**
 * Extracts the last `maxTurns` concise (user, assistant) message pairs from
 * an Antigravity `transcript.jsonl` file while ignoring bulky tool outputs.
 */
export function extractRecentMessages(
  transcriptPath: string,
  maxTurns: number,
  maxCharsPerMessage: number
): ConversationMessage[] {
  const entries = parseTranscriptEntries(transcriptPath);
  const messages: ConversationMessage[] = [];

  for (const entry of entries) {
    if (entry.type === 'USER_INPUT' || entry.role === 'user') {
      const cleaned = cleanUserContent(extractTextContent(entry.content));
      if (cleaned) {
        messages.push({ role: 'user', content: truncateText(cleaned, maxCharsPerMessage) });
      }
      continue;
    }

    if (entry.type === 'PLANNER_RESPONSE' || entry.role === 'assistant') {
      const text = extractTextContent(entry.content);
      if (text) {
        // Merge consecutive assistant response chunks within the same turn
        const prev = messages[messages.length - 1];
        if (prev && prev.role === 'assistant') {
          prev.content = truncateText(`${prev.content}\n\n${text}`, maxCharsPerMessage);
        } else {
          messages.push({ role: 'assistant', content: truncateText(text, maxCharsPerMessage) });
        }
      }
    }
  }

  const maxMessages = Math.max(2, maxTurns * 2);
  return messages.slice(-maxMessages);
}

/**
 * Inspects the most recent turn in `transcript.jsonl` (after the final USER_INPUT)
 * to check if any tool matching `toolNameSuffixes` was already called.
 */
export function hasLatestTurnCalledTool(
  transcriptPath: string,
  toolNameSuffixes: string[]
): boolean {
  const entries = parseTranscriptEntries(transcriptPath);
  if (entries.length === 0) return false;

  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i];
    if (entry.type === 'USER_INPUT' || entry.role === 'user') {
      break;
    }
    if (!Array.isArray(entry.tool_calls)) continue;
    for (const call of entry.tool_calls) {
      const name = call?.name ?? '';
      const lazyToolName =
        name === 'call_mcp_tool' && typeof call?.args?.ToolName === 'string'
          ? call.args.ToolName
          : '';
      const candidates = lazyToolName ? [name, lazyToolName] : [name];
      if (
        candidates.some((candidate) =>
          toolNameSuffixes.some(
            (suffix) =>
              candidate === suffix ||
              candidate.endsWith(`_${suffix}`) ||
              candidate.endsWith(`/${suffix}`)
          )
        )
      ) {
        return true;
      }
    }
  }
  return false;
}
