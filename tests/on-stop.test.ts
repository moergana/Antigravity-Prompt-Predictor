import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { handleStopHookEvent } from '../src/hook/on-stop.js';
import { INTERNAL_RECURSION_ENV } from '../src/providers/agy-cli-provider.js';
import { PluginStore } from '../src/shared/store.js';

const tempDirs: string[] = [];

function createFixture() {
  const dir = mkdtempSync(join(tmpdir(), 'pp-hook-'));
  tempDirs.push(dir);
  const store = new PluginStore(dir);
  const transcriptPath = join(dir, 'transcript.jsonl');
  writeFileSync(
    transcriptPath,
    [
      JSON.stringify({ type: 'USER_INPUT', content: '<USER_REQUEST>\n实现登录\n</USER_REQUEST>' }),
      JSON.stringify({ type: 'PLANNER_RESPONSE', content: '已完成登录模块。' })
    ].join('\n') + '\n',
    'utf8'
  );
  return { store, transcriptPath };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('Stop hook handler', () => {
  it('immediately exits with {} when recursion guard env is set', () => {
    const { store, transcriptPath } = createFixture();
    const out = handleStopHookEvent(
      { conversationId: 'c1', rootConversationId: 'c1', transcriptPath, fullyIdle: true },
      store,
      { [INTERNAL_RECURSION_ENV]: '1' }
    );
    expect(out).toEqual({});
    expect(store.readLatestTrigger()).toBeUndefined();
  });

  it('skips subagent conversations and incomplete idle states', () => {
    const { store, transcriptPath } = createFixture();
    expect(
      handleStopHookEvent(
        { conversationId: 'sub-1', rootConversationId: 'root-1', transcriptPath, fullyIdle: true },
        store,
        {}
      )
    ).toEqual({});

    expect(
      handleStopHookEvent(
        { conversationId: 'root-1', rootConversationId: 'root-1', transcriptPath, fullyIdle: false },
        store,
        {}
      )
    ).toEqual({});
  });

  it('writes trigger event and returns non-blocking {} in Mode 2 (subscription)', () => {
    const { store, transcriptPath } = createFixture();
    const out = handleStopHookEvent(
      {
        conversationId: 'c1',
        rootConversationId: 'c1',
        transcriptPath,
        lastUserInput: '实现登录',
        fullyIdle: true
      },
      store,
      {}
    );
    expect(out).toEqual({});
    expect(store.readLatestTrigger()?.transcriptPath).toBe(transcriptPath);
  });

  it('triggers publish_suggestions once in Mode 1A and prevents infinite loops', () => {
    const { store, transcriptPath } = createFixture();
    store.updateConfig({ mode: 'builtin_panel', autoTrigger: true });

    const first = handleStopHookEvent(
      {
        conversationId: 'c1',
        rootConversationId: 'c1',
        transcriptPath,
        fullyIdle: true,
        continuationActive: false
      },
      store,
      {}
    );
    expect(first.decision).toBe('continue');
    expect(first.reason).toContain('publish_suggestions');
    const firstEventId = store.readLatestTrigger()?.eventId;

    const second = handleStopHookEvent(
      {
        conversationId: 'c1',
        rootConversationId: 'c1',
        transcriptPath,
        fullyIdle: true,
        continuationActive: true
      },
      store,
      {}
    );
    expect(second).toEqual({});
    expect(store.readLatestTrigger()?.eventId).toBe(firstEventId);
  });

  it('triggers ask_question once in Mode 1B', () => {
    const { store, transcriptPath } = createFixture();
    store.updateConfig({ mode: 'builtin_ask_question', autoTrigger: true });

    const res = handleStopHookEvent(
      {
        conversationId: 'c1',
        rootConversationId: 'c1',
        transcriptPath,
        fullyIdle: true,
        continuationActive: false
      },
      store,
      {}
    );
    expect(res.decision).toBe('continue');
    expect(res.reason).toContain('ask_question');
  });
});
