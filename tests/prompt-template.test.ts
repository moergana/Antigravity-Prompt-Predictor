import { describe, expect, it } from 'vitest';
import {
  buildPredictionPrompts,
  parseSuggestionsFromText
} from '../src/providers/prompt-template.js';
import { DEFAULT_CONFIG } from '../src/shared/store.js';

describe('prompt template & JSON parsing', () => {
  it('builds localized prompts according to language preference', () => {
    const { systemPrompt, userPrompt } = buildPredictionPrompts(
      [
        { role: 'user', content: 'Explain MCP Apps' },
        { role: 'assistant', content: 'MCP Apps render HTML iframes...' }
      ],
      { ...DEFAULT_CONFIG, language: 'zh', suggestionCount: 2 }
    );

    expect(systemPrompt).toContain('Generate exactly 2 distinct candidate next prompts.');
    expect(systemPrompt).toContain('Simplified Chinese');
    expect(userPrompt).toContain('Explain MCP Apps');
  });

  it('parses fenced markdown JSON and deduplicates prompts', () => {
    const raw = `Here are the predictions:\n\`\`\`json\n{\n  "suggestions": [\n    {"label": "运行测试", "prompt": "运行 vitest 单元测试并修复失败项", "rationale": "验证改动"},\n    {"label": "重复项", "prompt": "运行 vitest 单元测试并修复失败项"},\n    {"label": "补充文档", "prompt": "更新 README 中的安装说明"}\n  ]\n}\n\`\`\``;
    const parsed = parseSuggestionsFromText(raw, 3);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toMatchObject({
      id: 's1',
      label: '运行测试',
      prompt: '运行 vitest 单元测试并修复失败项',
      rationale: '验证改动'
    });
    expect(parsed[1].id).toBe('s2');
  });

  it('caps results to maxCount and handles bare arrays', () => {
    const raw = '["第一步", "第二步", "第三步", "第四步"]';
    const parsed = parseSuggestionsFromText(raw, 2);
    expect(parsed).toHaveLength(2);
    expect(parsed[0].prompt).toBe('第一步');
    expect(parsed[1].prompt).toBe('第二步');
  });
});
