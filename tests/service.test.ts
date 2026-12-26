import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { PromptPredictorService } from '../src/server/mcp-server.js';

const tempDirs: string[] = [];

function createServiceFixture() {
  const dir = mkdtempSync(join(tmpdir(), 'pp-svc-'));
  tempDirs.push(dir);
  const service = new PromptPredictorService(dir);

  const transcriptA = join(dir, 'a.jsonl');
  const transcriptB = join(dir, 'b.jsonl');
  writeFileSync(
    transcriptA,
    [
      JSON.stringify({ type: 'USER_INPUT', content: '<USER_REQUEST>\n实现登录接口\n</USER_REQUEST>' }),
      JSON.stringify({ type: 'PLANNER_RESPONSE', content: '已完成登录接口。' })
    ].join('\n') + '\n',
    'utf8'
  );
  writeFileSync(
    transcriptB,
    [
      JSON.stringify({ type: 'USER_INPUT', content: '<USER_REQUEST>\n优化打包速度\n</USER_REQUEST>' }),
      JSON.stringify({ type: 'PLANNER_RESPONSE', content: '已完成 Vite 打包优化。' })
    ].join('\n') + '\n',
    'utf8'
  );

  return { service, transcriptA, transcriptB };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('PromptPredictorService multi-session isolation', () => {
  it('tracks independent predictions per conversationId and returns sorted session summaries', () => {
    const { service, transcriptA, transcriptB } = createServiceFixture();

    service.store.writeLatestTrigger({
      eventId: 'evt-a',
      conversationId: 'conv-a',
      transcriptPath: transcriptA,
      lastUserInput: '实现登录接口',
      timestamp: '2026-12-26T01:00:00Z'
    });
    service.publishBuiltinSuggestions(
      [{ label: '测登录', prompt: '补充登录鉴权单元测试' }],
      'conv-a'
    );

    service.store.writeLatestTrigger({
      eventId: 'evt-b',
      conversationId: 'conv-b',
      transcriptPath: transcriptB,
      lastUserInput: '优化打包速度',
      timestamp: '2026-12-26T02:00:00Z'
    });
    service.publishBuiltinSuggestions(
      [
        { label: '看体积', prompt: '分析打包产物体积分布' },
        { label: '加缓存', prompt: '为 CI 配置 pnpm 缓存' }
      ],
      'conv-b'
    );

    const stateDefault = service.getPanelState();
    expect(stateDefault.activeConversationId).toBe('conv-b');
    expect(stateDefault.sessions).toHaveLength(2);
    expect(stateDefault.sessions[0]?.recentContent).toBe('优化打包速度');
    expect(stateDefault.prediction.suggestions).toHaveLength(2);

    const stateA = service.getPanelState('conv-a');
    expect(stateA.activeConversationId).toBe('conv-a');
    expect(stateA.hasTranscriptContext).toBe(true);
    expect(stateA.prediction.suggestions[0].prompt).toBe('补充登录鉴权单元测试');

    const stateB = service.getPanelState('conv-b');
    expect(stateB.activeConversationId).toBe('conv-b');
    expect(stateB.prediction.suggestions[1].prompt).toBe('为 CI 配置 pnpm 缓存');
  });
});
