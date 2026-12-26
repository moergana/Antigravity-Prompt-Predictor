import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  cleanUserContent,
  extractRecentMessages,
  hasLatestTurnCalledTool
} from '../src/shared/transcript.js';

const tempDirs: string[] = [];

function createTempTranscript(lines: unknown[]): string {
  const dir = mkdtempSync(join(tmpdir(), 'pp-transcript-'));
  tempDirs.push(dir);
  const filePath = join(dir, 'transcript.jsonl');
  writeFileSync(filePath, lines.map((l) => JSON.stringify(l)).join('\n') + '\n', 'utf8');
  return filePath;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('transcript parser', () => {
  it('strips Antigravity wrapper tags from USER_INPUT', () => {
    const raw = `<USER_REQUEST>\n帮我写一个单元测试\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe current local time is: 2026-12-26\n</ADDITIONAL_METADATA>`;
    expect(cleanUserContent(raw)).toBe('帮我写一个单元测试');
  });

  it('extracts recent user/assistant turns while skipping GENERIC tool logs', () => {
    const file = createTempTranscript([
      {
        type: 'USER_INPUT',
        content: '<USER_REQUEST>\n第一轮问题\n</USER_REQUEST>'
      },
      {
        type: 'PLANNER_RESPONSE',
        tool_calls: [{ name: 'search_web', args: {} }]
      },
      {
        type: 'GENERIC',
        content: 'huge tool output that should be ignored'
      },
      {
        type: 'PLANNER_RESPONSE',
        content: '第一轮回答'
      },
      {
        type: 'USER_INPUT',
        content: '<USER_REQUEST>\n第二轮问题\n</USER_REQUEST>'
      },
      {
        type: 'PLANNER_RESPONSE',
        content: '第二轮回答'
      }
    ]);

    const recent = extractRecentMessages(file, 1, 2000);
    expect(recent).toEqual([
      { role: 'user', content: '第二轮问题' },
      { role: 'assistant', content: '第二轮回答' }
    ]);

    const twoTurns = extractRecentMessages(file, 2, 2000);
    expect(twoTurns).toHaveLength(4);
    expect(twoTurns[0].content).toBe('第一轮问题');
    expect(twoTurns[3].content).toBe('第二轮回答');
  });

  it('detects whether the latest turn already invoked a matching tool (direct or lazy call_mcp_tool)', () => {
    const file = createTempTranscript([
      { type: 'USER_INPUT', content: '<USER_REQUEST>\nhello\n</USER_REQUEST>' },
      {
        type: 'PLANNER_RESPONSE',
        tool_calls: [{ name: 'mcp_prompt-predictor_predictor_publish_suggestions', args: {} }]
      }
    ]);

    expect(hasLatestTurnCalledTool(file, ['publish_suggestions'])).toBe(true);
    expect(hasLatestTurnCalledTool(file, ['ask_question'])).toBe(false);

    const lazyFile = createTempTranscript([
      { type: 'USER_INPUT', content: '<USER_REQUEST>\nhello lazy\n</USER_REQUEST>' },
      {
        type: 'PLANNER_RESPONSE',
        tool_calls: [
          {
            name: 'call_mcp_tool',
            args: { ServerName: 'prompt-predictor_predictor', ToolName: 'publish_suggestions' }
          }
        ]
      }
    ]);

    expect(hasLatestTurnCalledTool(lazyFile, ['publish_suggestions'])).toBe(true);
    expect(hasLatestTurnCalledTool(lazyFile, ['ask_question'])).toBe(false);
  });

  it('stops tool lookup at the latest USER_INPUT boundary', () => {
    const file = createTempTranscript([
      { type: 'USER_INPUT', content: '<USER_REQUEST>\nturn 1\n</USER_REQUEST>' },
      { type: 'PLANNER_RESPONSE', tool_calls: [{ name: 'ask_question', args: {} }] },
      { type: 'USER_INPUT', content: '<USER_REQUEST>\nturn 2\n</USER_REQUEST>' },
      { type: 'PLANNER_RESPONSE', content: 'turn 2 response' }
    ]);

    expect(hasLatestTurnCalledTool(file, ['ask_question'])).toBe(false);
  });
});
