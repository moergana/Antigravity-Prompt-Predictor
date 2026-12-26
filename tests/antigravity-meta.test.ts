import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  deriveRecentContentPreview,
  parseAnnotationPbtxtTitle,
  readAntigravityConversationTitle,
  resolveConversationDisplayTitle,
  unescapePbtxtString
} from '../src/shared/antigravity-meta.js';

const tempDirs: string[] = [];

function createTempRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pp-meta-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('antigravity-meta conversation titles', () => {
  it('decodes UTF-8, octal, and unicode escapes in pbtxt titles', () => {
    expect(unescapePbtxtString('Hello \\344\\270\\255\\346\\226\\207')).toBe('Hello 中文');
    expect(unescapePbtxtString('UI \\u8bbe\\u8ba1')).toBe('UI 设计');
    expect(
      parseAnnotationPbtxtTitle(
        'title:"Antigravity Prompt Predictor UI Redesign"  last_user_view_time:{seconds:1798266819}'
      )
    ).toBe('Antigravity Prompt Predictor UI Redesign');
    expect(parseAnnotationPbtxtTitle('title:"C语言作业批改助手"')).toBe('C语言作业批改助手');
  });

  it('reads real conversation titles from annotations/<id>.pbtxt and falls back cleanly', () => {
    const root = createTempRoot();
    mkdirSync(join(root, 'annotations'), { recursive: true });
    writeFileSync(
      join(root, 'annotations', 'conv-ui-123.pbtxt'),
      'title:"Prompt Predictor UI 升级"  last_user_view_time:{seconds:123}',
      'utf8'
    );

    expect(readAntigravityConversationTitle('conv-ui-123', { antigravityRoot: root })).toBe(
      'Prompt Predictor UI 升级'
    );

    // Real title takes priority over cwd basename
    expect(
      resolveConversationDisplayTitle({
        conversationId: 'conv-ui-123',
        cwd: '/workspace/my-project',
        antigravityRoot: root
      })
    ).toBe('Prompt Predictor UI 升级');

    // Falls back to workspace folder name (not raw message text) when annotation is absent
    expect(
      resolveConversationDisplayTitle({
        conversationId: 'conv-no-title',
        cwd: 'f:\\Projects\\antigravity-prompt-predictor',
        antigravityRoot: root
      })
    ).toBe('antigravity-prompt-predictor');

    // Falls back to short session ID when neither title nor cwd exists
    expect(
      resolveConversationDisplayTitle({
        conversationId: 'abcdef12-3456-7890',
        antigravityRoot: root
      })
    ).toBe('会话 abcdef12');
  });

  it('derives clean truncated recent content previews for hover cards', () => {
    const preview = deriveRecentContentPreview(
      '<USER_REQUEST>\n帮我把会话按钮改成显示会话名称\n\n并加上悬浮预览\n</USER_REQUEST>',
      24
    );
    expect(preview).toBe('帮我把会话按钮改成显示会话名称 并加上悬浮预览');

    const longPreview = deriveRecentContentPreview('a'.repeat(150), 20);
    expect(longPreview).toBe(`${'a'.repeat(20)}…`);
  });
});
