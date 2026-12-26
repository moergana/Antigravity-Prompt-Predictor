import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { PromptPredictorService } from '../src/server/mcp-server.js';
import { cleanupDataDirsOnUninstall, getDataPaths } from '../src/shared/paths.js';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function createFakeAgyConversation(
  agyRoot: string,
  convId: string,
  title: string,
  viewSeconds: number,
  userText = '测试对话内容'
): string {
  const logsDir = join(agyRoot, 'brain', convId, '.system_generated', 'logs');
  mkdirSync(logsDir, { recursive: true });
  mkdirSync(join(agyRoot, 'conversations'), { recursive: true });
  mkdirSync(join(agyRoot, 'annotations'), { recursive: true });

  const transcriptPath = join(logsDir, 'transcript_full.jsonl');
  writeFileSync(
    transcriptPath,
    `${JSON.stringify({ type: 'USER_INPUT', content: `<USER_REQUEST>\n${userText}\n</USER_REQUEST>` })}\n`,
    'utf8'
  );
  writeFileSync(join(agyRoot, 'conversations', `${convId}.db`), 'sqlite-placeholder', 'utf8');
  writeFileSync(
    join(agyRoot, 'annotations', `${convId}.pbtxt`),
    `title:"${title}"  last_user_view_time:{seconds:${viewSeconds}  nanos:0}\n`,
    'utf8'
  );
  return transcriptPath;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('session-bound lifecycle, auto-switching, and uninstall cleanup', () => {
  it('physically deletes target session predictions and unlinks latest-turn.json when last session is deleted', () => {
    const dataDir = makeTempDir('pp-del-data-');
    const service = new PromptPredictorService(dataDir);

    service.store.writeLatestTrigger({
      eventId: 'evt-1',
      conversationId: 'conv-1',
      transcriptPath: join(dataDir, '1.jsonl'),
      lastUserInput: '第一条会话',
      timestamp: '2026-12-26T01:00:00Z'
    });
    service.publishBuiltinSuggestions([{ label: '建议1', prompt: '执行测试 1' }], 'conv-1');

    service.store.writeLatestTrigger({
      eventId: 'evt-2',
      conversationId: 'conv-2',
      transcriptPath: join(dataDir, '2.jsonl'),
      lastUserInput: '第二条会话',
      timestamp: '2026-12-26T02:00:00Z'
    });
    service.publishBuiltinSuggestions([{ label: '建议2', prompt: '执行测试 2' }], 'conv-2');

    // Delete first session
    const afterFirst = service.deleteSessionPredictions('conv-1');
    expect(afterFirst.sessions.map((s) => s.conversationId)).toEqual(['conv-2']);
    const persistedAfterFirst = JSON.parse(
      readFileSync(join(dataDir, 'predictions.json'), 'utf8')
    ) as { sessions: Record<string, unknown> };
    expect('conv-1' in persistedAfterFirst.sessions).toBe(false);
    expect('conv-2' in persistedAfterFirst.sessions).toBe(true);

    // Trigger file keeps only conv-2
    const trigAfterFirst = JSON.parse(readFileSync(join(dataDir, 'latest-turn.json'), 'utf8')) as {
      conversationId: string;
      byConversation: Record<string, unknown>;
    };
    expect(trigAfterFirst.conversationId).toBe('conv-2');
    expect('conv-1' in trigAfterFirst.byConversation).toBe(false);

    // Delete last remaining session -> latest-turn.json is physically unlinked
    const afterSecond = service.deleteSessionPredictions('conv-2');
    expect(afterSecond.sessions).toEqual([]);
    expect(existsSync(join(dataDir, 'latest-turn.json'))).toBe(false);
    const persistedAfterSecond = JSON.parse(
      readFileSync(join(dataDir, 'predictions.json'), 'utf8')
    ) as { sessions: Record<string, unknown> };
    expect(Object.keys(persistedAfterSecond.sessions)).toEqual([]);
  });

  it('auto-purges predictions when the owning Antigravity conversation is deleted from disk', () => {
    const agyRoot = makeTempDir('pp-agy-del-');
    const dataDir = makeTempDir('pp-agy-del-data-');
    const idKeep = '11111111-1111-4111-8111-111111111111';
    const idGone = '22222222-2222-4222-8222-222222222222';

    const tKeep = createFakeAgyConversation(agyRoot, idKeep, '保留会话', 1798270000);
    const tGone = createFakeAgyConversation(agyRoot, idGone, '已删会话', 1798270010);

    const service = new PromptPredictorService(dataDir, { antigravityRoot: agyRoot });
    service.store.writeLatestTrigger({
      eventId: 'evt-keep',
      conversationId: idKeep,
      transcriptPath: tKeep,
      lastUserInput: '保留',
      timestamp: '2026-12-26T01:00:00Z'
    });
    service.publishBuiltinSuggestions([{ label: '保留项', prompt: '继续开发' }], idKeep);

    service.store.writeLatestTrigger({
      eventId: 'evt-gone',
      conversationId: idGone,
      transcriptPath: tGone,
      lastUserInput: '删除',
      timestamp: '2026-12-26T02:00:00Z'
    });
    service.publishBuiltinSuggestions([{ label: '待删除', prompt: '这条应被自动删掉' }], idGone);

    // Simulate user deleting idGone inside Antigravity
    rmSync(join(agyRoot, 'brain', idGone), { recursive: true, force: true });
    rmSync(join(agyRoot, 'conversations', `${idGone}.db`), { force: true });
    rmSync(join(agyRoot, 'annotations', `${idGone}.pbtxt`), { force: true });

    const removed = service.reconcileDeletedConversations(true);
    expect(removed).toEqual([idGone]);

    const state = service.getPanelState();
    expect(state.sessions.map((s) => s.conversationId)).toEqual([idKeep]);
    const persisted = JSON.parse(readFileSync(join(dataDir, 'predictions.json'), 'utf8')) as {
      sessions: Record<string, unknown>;
    };
    expect(idGone in persisted.sessions).toBe(false);
    expect(idKeep in persisted.sessions).toBe(true);
  });

  it('auto-switches active predictions following annotations last_user_view_time', () => {
    const agyRoot = makeTempDir('pp-agy-focus-');
    const dataDir = makeTempDir('pp-agy-focus-data-');
    const idA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const idB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const idC = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

    const tA = createFakeAgyConversation(agyRoot, idA, '会话 A', 1800000100);
    const tB = createFakeAgyConversation(agyRoot, idB, '会话 B', 1800000200);
    createFakeAgyConversation(agyRoot, idC, '会话 C（无候选）', 1800000050);

    const service = new PromptPredictorService(dataDir, { antigravityRoot: agyRoot });
    service.store.writeLatestTrigger({
      eventId: 'evt-a',
      conversationId: idA,
      transcriptPath: tA,
      lastUserInput: 'A',
      timestamp: '2026-12-26T01:00:00Z'
    });
    service.publishBuiltinSuggestions([{ label: 'A建议', prompt: '执行 A' }], idA);

    service.store.writeLatestTrigger({
      eventId: 'evt-b',
      conversationId: idB,
      transcriptPath: tB,
      lastUserInput: 'B',
      timestamp: '2026-12-26T02:00:00Z'
    });
    service.publishBuiltinSuggestions([{ label: 'B建议', prompt: '执行 B' }], idB);

    // Initially B is latest viewed
    let state = service.getPanelState();
    expect(state.hostFocusedConversationId).toBe(idB);
    expect(state.activeConversationId).toBe(idB);
    expect(state.prediction.suggestions[0]?.prompt).toBe('执行 B');

    // User switches to A in Antigravity
    writeFileSync(
      join(agyRoot, 'annotations', `${idA}.pbtxt`),
      'title:"会话 A"  last_user_view_time:{seconds:1800000300  nanos:0}\n',
      'utf8'
    );
    state = service.getPanelState();
    expect(state.hostFocusedConversationId).toBe(idA);
    expect(state.activeConversationId).toBe(idA);
    expect(state.prediction.suggestions[0]?.prompt).toBe('执行 A');

    // User switches to unpredicted C -> empty state, C not added to dropdown sessions[]
    writeFileSync(
      join(agyRoot, 'annotations', `${idC}.pbtxt`),
      'title:"会话 C（无候选）"  last_user_view_time:{seconds:1800000400  nanos:0}\n',
      'utf8'
    );
    state = service.getPanelState();
    expect(state.hostFocusedConversationId).toBe(idC);
    expect(state.activeConversationId).toBeUndefined();
    expect(state.prediction.suggestions).toEqual([]);
    expect(state.hasTranscriptContext).toBe(true);
    expect(state.sessions.map((s) => s.conversationId).sort()).toEqual([idA, idB].sort());
  });

  it('migrates legacy predictions into <pluginRoot>/.runtime and cleans up both dirs after uninstall', () => {
    const dataDir = makeTempDir('pp-mig-data-');
    const pluginRoot = makeTempDir('pp-mig-plugin-');
    writeFileSync(join(pluginRoot, 'plugin.json'), '{"name":"prompt-predictor"}\n', 'utf8');
    writeFileSync(join(dataDir, 'predictions.json'), '{"version":2,"sessions":{}}\n', 'utf8');
    writeFileSync(join(dataDir, 'latest-turn.json'), '{"eventId":"e1"}\n', 'utf8');
    writeFileSync(join(dataDir, 'config.json'), '{"mode":"subscription"}\n', 'utf8');

    const paths = getDataPaths(dataDir, { pluginRoot });
    expect(paths.runtimeDir).toBe(join(pluginRoot, '.runtime'));
    expect(paths.statePath).toBe(join(pluginRoot, '.runtime', 'predictions.json'));
    expect(paths.triggerPath).toBe(join(pluginRoot, '.runtime', 'latest-turn.json'));
    expect(paths.configPath).toBe(join(dataDir, 'config.json'));

    // Migrated into .runtime/ and removed from legacy plugin_data dir
    expect(existsSync(join(pluginRoot, '.runtime', 'predictions.json'))).toBe(true);
    expect(existsSync(join(pluginRoot, '.runtime', 'latest-turn.json'))).toBe(true);
    expect(existsSync(join(dataDir, 'predictions.json'))).toBe(false);
    expect(existsSync(join(dataDir, 'latest-turn.json'))).toBe(false);
    expect(existsSync(join(dataDir, 'config.json'))).toBe(true);

    // While plugin.json still exists, cleanup is a no-op
    cleanupDataDirsOnUninstall(paths);
    expect(existsSync(paths.runtimeDir)).toBe(true);
    expect(existsSync(paths.dataDir)).toBe(true);

    // Once plugin.json is removed (plugin uninstalled), both runtimeDir and dataDir are removed
    rmSync(join(pluginRoot, 'plugin.json'), { force: true });
    cleanupDataDirsOnUninstall(paths);
    expect(existsSync(paths.runtimeDir)).toBe(false);
    expect(existsSync(paths.dataDir)).toBe(false);
  });
});
