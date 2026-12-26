import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { maskApiKey, PluginStore, toPublicConfig } from '../src/shared/store.js';

const tempDirs: string[] = [];

function createStore(): PluginStore {
  const dir = mkdtempSync(join(tmpdir(), 'pp-store-'));
  tempDirs.push(dir);
  return new PluginStore(dir);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('PluginStore', () => {
  it('returns sensible defaults and preserves API keys across partial updates', () => {
    const store = createStore();
    const initial = store.readConfig();
    expect(initial.mode).toBe('subscription');
    expect(initial.panelCompact).toBe(false);
    expect(initial.sendShortcut).toBe('ctrl_enter');
    expect(initial.subscription.model).toBe('');
    expect(initial.suggestionCount).toBe(3);

    const savedWithKey = store.updateConfig({
      mode: 'custom_api',
      customApi: {
        protocol: 'openai_compatible',
        baseUrl: 'https://api.deepseek.com/v1/',
        model: 'deepseek-chat',
        apiKey: 'sk-1234567890abcdef'
      }
    });
    expect(savedWithKey.customApi.baseUrl).toBe('https://api.deepseek.com/v1');
    expect(savedWithKey.customApi.apiKey).toBe('sk-1234567890abcdef');

    // Partial update without apiKey keeps the saved secret intact
    const afterModeSwitch = store.updateConfig({ suggestionCount: 4, sendShortcut: 'enter' });
    expect(afterModeSwitch.suggestionCount).toBe(4);
    expect(afterModeSwitch.sendShortcut).toBe('enter');
    expect(afterModeSwitch.customApi.apiKey).toBe('sk-1234567890abcdef');

    // Public projection redacts raw secret
    const pub = toPublicConfig(afterModeSwitch);
    expect(pub.customApi.hasApiKey).toBe(true);
    expect(pub.customApi.apiKeyMasked).toBe('sk-1••••cdef');
    expect('apiKey' in pub.customApi).toBe(false);

    // Explicit clear removes the key
    const cleared = store.updateConfig({ customApi: { clearApiKey: true } });
    expect(cleared.customApi.apiKey).toBe('');
    expect(maskApiKey('short')).toBe('••••••••');
  });

  it('persists prediction state and trigger events cleanly', () => {
    const store = createStore();
    store.writePredictionState({
      status: 'ready',
      suggestions: [{ id: 's1', label: '测试', prompt: '执行 pnpm test' }],
      sourceMode: 'subscription',
      sourceModel: 'gemini-4-hydrogen-low'
    });
    expect(store.readPredictionState().suggestions).toHaveLength(1);

    store.writeLatestTrigger({
      eventId: 'evt-1',
      conversationId: 'conv-1',
      transcriptPath: '/tmp/t.jsonl',
      lastUserInput: 'hi',
      timestamp: '2026-12-26T00:00:00Z'
    });
    expect(store.readLatestTrigger()?.eventId).toBe('evt-1');
  });

  it('isolates predictions and triggers across concurrent conversations and migrates v1 files', () => {
    const store = createStore();

    // Legacy v1 predictions.json migrates seamlessly into v2 session store
    writeFileSync(
      join(store.dataDir, 'predictions.json'),
      JSON.stringify({
        status: 'ready',
        conversationId: 'conv-legacy',
        lastUserInput: '历史对话问题',
        suggestions: [{ id: 's1', label: '旧建议', prompt: '继续旧任务' }],
        updatedAt: '2026-12-26T00:00:00Z'
      }),
      'utf8'
    );
    expect(store.readPredictionState('conv-legacy').suggestions[0].label).toBe('旧建议');

    // Concurrent conversations persist independently without overwriting each other
    store.writeSessionPrediction('conv-a', {
      status: 'ready',
      lastUserInput: '实现登录接口',
      suggestions: [{ id: 's1', label: 'A建议', prompt: '补充登录单测' }],
      updatedAt: '2026-12-26T01:00:00Z'
    });
    store.writeSessionPrediction('conv-b', {
      status: 'generating',
      lastUserInput: '优化构建脚本',
      suggestions: [{ id: 's1', label: 'B建议', prompt: '检查打包体积' }],
      updatedAt: '2026-12-26T02:00:00Z'
    });

    expect(store.readPredictionState('conv-a').suggestions[0].prompt).toBe('补充登录单测');
    expect(store.readPredictionState('conv-b').status).toBe('generating');
    expect(store.readPredictionState('conv-b').suggestions[0].prompt).toBe('检查打包体积');

    // Concurrent triggers keep both conversations in readAllTriggers()
    store.writeLatestTrigger({
      eventId: 'evt-a',
      conversationId: 'conv-a',
      transcriptPath: '/tmp/a.jsonl',
      lastUserInput: '实现登录接口',
      timestamp: '2026-12-26T01:00:00Z'
    });
    store.writeLatestTrigger({
      eventId: 'evt-b',
      conversationId: 'conv-b',
      transcriptPath: '/tmp/b.jsonl',
      lastUserInput: '优化构建脚本',
      timestamp: '2026-12-26T02:00:00Z'
    });

    const allTriggers = store.readAllTriggers();
    expect(allTriggers.map((t) => t.conversationId)).toEqual(['conv-a', 'conv-b']);
    expect(store.readLatestTrigger('conv-a')?.eventId).toBe('evt-a');
    expect(store.readLatestTrigger('conv-b')?.eventId).toBe('evt-b');
  });
});
