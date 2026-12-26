import type { ConversationMessage, OutputLanguage, PluginConfig, PromptSuggestion } from '../shared/types.js';

export const PREDICTION_JSON_SCHEMA = {
  type: 'object',
  properties: {
    suggestions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          label: { type: 'string' },
          prompt: { type: 'string' },
          rationale: { type: 'string' }
        },
        required: ['label', 'prompt']
      }
    }
  },
  required: ['suggestions']
} as const;

export const DEFAULT_SYSTEM_PROMPT = `You predict the user's most likely next prompt in an ongoing AI assistant conversation.
Rules:
1. Return strictly valid JSON matching {"suggestions": [{"label": "...", "prompt": "...", "rationale": "..."}]}.
2. Each "prompt" must be written from the user's perspective, concrete, actionable, and ready to send as-is.
3. Make suggestions distinct: cover logical next steps (e.g., verify/test, refine/fix, explore alternative, or move to the next task).
4. Keep "label" short (2-6 words) and "rationale" concise (1 short sentence).
5. Do NOT call any tools, read files, or run commands. Do not wrap the response in markdown prose; output JSON only.`;

function languageInstruction(language: OutputLanguage): string {
  if (language === 'zh') {
    return 'All suggestion labels, prompts, and rationales MUST be written in Simplified Chinese (简体中文).';
  }
  if (language === 'en') {
    return 'All suggestion labels, prompts, and rationales MUST be written in English.';
  }
  return 'Match the primary language used by the user in the recent conversation.';
}

export function buildPredictionPrompts(
  messages: ConversationMessage[],
  config: PluginConfig
): { systemPrompt: string; userPrompt: string } {
  const baseSystem = config.customSystemPrompt.trim() || DEFAULT_SYSTEM_PROMPT;
  const systemPrompt = [
    baseSystem,
    `Generate exactly ${config.suggestionCount} distinct candidate next prompts.`,
    languageInstruction(config.language)
  ].join('\n');

  const transcriptBlock = messages
    .map((m, idx) => {
      const speaker = m.role === 'user' ? 'USER' : 'ASSISTANT';
      return `[${idx + 1}] ${speaker}:\n${m.content}`;
    })
    .join('\n\n---\n\n');

  const userPrompt = [
    'Here is the recent conversation excerpt:',
    '',
    transcriptBlock,
    '',
    `Predict the ${config.suggestionCount} most likely next prompts the USER would send next.`,
    'Return ONLY a JSON object with shape: {"suggestions": [{"label": "...", "prompt": "...", "rationale": "..."}]}'
  ].join('\n');

  return { systemPrompt, userPrompt };
}

function normalizeSuggestionItems(rawItems: unknown, maxCount: number): PromptSuggestion[] {
  if (!Array.isArray(rawItems)) return [];
  const seen = new Set<string>();
  const results: PromptSuggestion[] = [];

  for (const item of rawItems) {
    if (results.length >= maxCount) break;
    if (typeof item === 'string') {
      const prompt = item.trim();
      if (!prompt || seen.has(prompt)) continue;
      seen.add(prompt);
      results.push({
        id: `s${results.length + 1}`,
        label: `建议 ${results.length + 1}`,
        prompt
      });
      continue;
    }
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const prompt = typeof record.prompt === 'string' ? record.prompt.trim() : '';
    if (!prompt || seen.has(prompt)) continue;
    seen.add(prompt);

    const label =
      typeof record.label === 'string' && record.label.trim()
        ? record.label.trim().slice(0, 48)
        : `建议 ${results.length + 1}`;
    const rationale =
      typeof record.rationale === 'string' && record.rationale.trim()
        ? record.rationale.trim().slice(0, 160)
        : undefined;

    results.push({
      id: `s${results.length + 1}`,
      label,
      prompt,
      ...(rationale ? { rationale } : {})
    });
  }

  return results;
}

export function extractSuggestionsFromStructured(
  payload: unknown,
  maxCount: number
): PromptSuggestion[] {
  if (!payload) return [];
  if (Array.isArray(payload)) {
    return normalizeSuggestionItems(payload, maxCount);
  }
  if (typeof payload === 'object' && 'suggestions' in payload) {
    return normalizeSuggestionItems((payload as { suggestions: unknown }).suggestions, maxCount);
  }
  return [];
}

/**
 * Parses model text output into normalized suggestions, tolerating JSON wrapped
 * inside Markdown code fences or surrounded by brief explanatory text.
 */
export function parseSuggestionsFromText(rawText: string, maxCount: number): PromptSuggestion[] {
  const trimmed = rawText.trim();
  if (!trimmed) return [];

  const candidates: string[] = [trimmed];

  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fencedMatch?.[1]) {
    candidates.push(fencedMatch[1].trim());
  }

  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
  }

  const firstBracket = trimmed.indexOf('[');
  const lastBracket = trimmed.lastIndexOf(']');
  if (firstBracket !== -1 && lastBracket > firstBracket) {
    candidates.push(trimmed.slice(firstBracket, lastBracket + 1));
  }

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as unknown;
      const suggestions = extractSuggestionsFromStructured(parsed, maxCount);
      if (suggestions.length > 0) {
        return suggestions;
      }
    } catch {
      // Try next extraction strategy
    }
  }

  return [];
}
