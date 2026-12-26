import { describe, expect, it } from 'vitest';
import {
  docHasCopyOnlySlashCommand,
  markdownToTiptapDoc,
  tiptapDocToMarkdown
} from '../ui/src/utils/draft-markdown.js';

describe('draft-markdown Tiptap conversion', () => {
  it('round-trips ordered lists, bullet lists, inline code, and bold text cleanly', () => {
    const input = [
      '请按以下顺序处理 **核心问题**：',
      '1. 检查 `store.ts` 的标题解析逻辑',
      '2. 补充单元测试并执行 `pnpm test`',
      '- 确保深色模式对比度清晰',
      '- 确保浅色模式阴影自然'
    ].join('\n');

    const doc = markdownToTiptapDoc(input);
    expect(doc.content?.map((n) => n.type)).toEqual(['paragraph', 'orderedList', 'bulletList']);
    expect(tiptapDocToMarkdown(doc)).toBe(input);
  });

  it('parses and serializes @[file] mentions and /slash chips without corrupting file paths', () => {
    const input = '/frontend-design 优化 @[f:\\proj\\ui\\src\\App.vue] 并对比 /src/style.css 样式';
    const doc = markdownToTiptapDoc(input);
    const inline = doc.content?.[0]?.content ?? [];

    expect(inline.some((n) => n.type === 'slashCommand' && n.attrs?.name === 'frontend-design')).toBe(true);
    expect(inline.some((n) => n.type === 'fileMention' && n.attrs?.label === 'App.vue')).toBe(true);
    // Path `/src/style.css` must remain plain text, not a slash command chip
    expect(inline.some((n) => n.type === 'slashCommand' && n.attrs?.name === 'src')).toBe(false);
    expect(docHasCopyOnlySlashCommand(doc)).toBe(false);
    expect(tiptapDocToMarkdown(doc)).toBe(input);
  });

  it('flags client-only built-in commands like /compact for copy guidance', () => {
    const doc = markdownToTiptapDoc('/compact 总结刚才的改动');
    expect(docHasCopyOnlySlashCommand(doc)).toBe(true);
    expect(tiptapDocToMarkdown(doc)).toBe('/compact 总结刚才的改动');
  });
});
