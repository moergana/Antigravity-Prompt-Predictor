import { mkdtempSync, rmSync } from 'node:fs';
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
    const afterModeSwitch = store.updateConfig({ suggestionCount: 4 });
    expect(afterModeSwitch.suggestionCount).toBe(4);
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
});
