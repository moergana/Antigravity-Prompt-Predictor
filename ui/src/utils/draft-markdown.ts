import type { JSONContent } from '@tiptap/core';

const CLIENT_COPY_ONLY_COMMANDS = new Set([
  'plan',
  'grill-me',
  'goal',
  'boost',
  'compact',
  'browser',
  'schedule',
  'teamwork',
  'swarm',
  'learn',
  'plugin',
  'theme'
]);

function extractBasename(rawPath: string): string {
  const cleaned = rawPath.replace(/[\\/]+$/, '');
  const idx = Math.max(cleaned.lastIndexOf('/'), cleaned.lastIndexOf('\\'));
  return idx >= 0 ? cleaned.slice(idx + 1) : cleaned;
}

/**
 * Parse inline Markdown tokens (`@[path]`, `/command`, `` `code` ``, `**bold**`, `*italic*`)
 * into Tiptap inline JSONContent nodes.
 */
function parseInlineMarkdown(text: string): JSONContent[] {
  if (!text) return [];

  const nodes: JSONContent[] = [];
  let cursor = 0;

  // Match @[path], leading/space-delimited /command, `code`, **bold**, or *italic*
  const tokenRe =
    /@\[([^\]]+)\]|(^|[\s(（])\/([a-z][a-z0-9_-]{1,40})(?=$|[\s,.;:!?，。；：！？)）])|`([^`\n]+)`|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*/g;

  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(text)) !== null) {
    const start = match.index;
    const prefix = match[2] ?? '';

    if (start > cursor) {
      nodes.push({ type: 'text', text: text.slice(cursor, start) });
    }

    if (match[1] !== undefined) {
      // @[fullPath]
      const fullPath = match[1].trim();
      const label = extractBasename(fullPath) || fullPath;
      nodes.push({
        type: 'fileMention',
        attrs: {
          label,
          relativePath: fullPath,
          fullPath,
          kind: 'file'
        }
      });
    } else if (match[3] !== undefined) {
      // /command or /skill
      if (prefix) {
        nodes.push({ type: 'text', text: prefix });
      }
      const cmdName = match[3];
      const requiresCopy = CLIENT_COPY_ONLY_COMMANDS.has(cmdName.toLowerCase());
      nodes.push({
        type: 'slashCommand',
        attrs: {
          name: cmdName,
          kind: requiresCopy ? 'command' : 'skill',
          requiresCopy
        }
      });
    } else if (match[4] !== undefined) {
      nodes.push({
        type: 'text',
        text: match[4],
        marks: [{ type: 'code' }]
      });
    } else if (match[5] !== undefined) {
      nodes.push({
        type: 'text',
        text: match[5],
        marks: [{ type: 'bold' }]
      });
    } else if (match[6] !== undefined) {
      nodes.push({
        type: 'text',
        text: match[6],
        marks: [{ type: 'italic' }]
      });
    }

    cursor = start + match[0].length;
  }

  if (cursor < text.length) {
    nodes.push({ type: 'text', text: text.slice(cursor) });
  }

  return nodes;
}

function makeParagraph(text: string): JSONContent {
  const inline = parseInlineMarkdown(text);
  return inline.length > 0 ? { type: 'paragraph', content: inline } : { type: 'paragraph' };
}

/**
 * Convert plain Markdown text into a Tiptap JSONContent document supporting
 * ordered lists, bullet lists, blockquotes, fenced code blocks, inline styles,
 * `@[path]` file chips, and `/command` chips.
 */
export function markdownToTiptapDoc(markdown: string): JSONContent {
  const normalized = markdown.replace(/\r\n?/g, '\n');
  if (!normalized) {
    return { type: 'doc', content: [{ type: 'paragraph' }] };
  }

  const lines = normalized.split('\n');
  const blocks: JSONContent[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    const fenceMatch = line.match(/^```(\S*)\s*$/);
    if (fenceMatch) {
      const lang = fenceMatch[1] || null;
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1; // skip closing fence
      const codeText = codeLines.join('\n');
      blocks.push({
        type: 'codeBlock',
        attrs: lang ? { language: lang } : {},
        ...(codeText ? { content: [{ type: 'text', text: codeText }] } : {})
      });
      continue;
    }

    // Blank line: preserve empty paragraph only if followed by more content and not adjacent to lists
    if (line.trim() === '') {
      i += 1;
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: JSONContent[] = [];
      const firstMatch = line.match(/^\s*(\d+)\.\s+/);
      const start = firstMatch ? Math.max(1, Number(firstMatch[1]) || 1) : 1;
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        const itemText = lines[i].replace(/^\s*\d+\.\s+/, '');
        items.push({
          type: 'listItem',
          content: [makeParagraph(itemText)]
        });
        i += 1;
      }
      blocks.push({
        type: 'orderedList',
        attrs: { start },
        content: items
      });
      continue;
    }

    // Bullet list
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: JSONContent[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        const itemText = lines[i].replace(/^\s*[-*+]\s+/, '');
        items.push({
          type: 'listItem',
          content: [makeParagraph(itemText)]
        });
        i += 1;
      }
      blocks.push({
        type: 'bulletList',
        content: items
      });
      continue;
    }

    // Blockquote
    if (/^>\s?/.test(line)) {
      const quoteParagraphs: JSONContent[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        quoteParagraphs.push(makeParagraph(lines[i].replace(/^>\s?/, '')));
        i += 1;
      }
      blocks.push({
        type: 'blockquote',
        content: quoteParagraphs
      });
      continue;
    }

    // Normal paragraph line
    blocks.push(makeParagraph(line));
    i += 1;
  }

  return {
    type: 'doc',
    content: blocks.length > 0 ? blocks : [{ type: 'paragraph' }]
  };
}

function serializeInlineNodes(content?: JSONContent[]): string {
  if (!Array.isArray(content) || content.length === 0) return '';
  let out = '';

  for (const node of content) {
    if (node.type === 'text') {
      let chunk = node.text ?? '';
      const marks = node.marks ?? [];
      const hasCode = marks.some((m) => m.type === 'code');
      const hasBold = marks.some((m) => m.type === 'bold');
      const hasItalic = marks.some((m) => m.type === 'italic');
      if (hasCode) {
        chunk = `\`${chunk}\``;
      } else {
        if (hasBold) chunk = `**${chunk}**`;
        if (hasItalic) chunk = `*${chunk}*`;
      }
      out += chunk;
    } else if (node.type === 'hardBreak') {
      out += '\n';
    } else if (node.type === 'fileMention') {
      const fullPath = String(node.attrs?.fullPath || node.attrs?.relativePath || node.attrs?.label || '').trim();
      if (fullPath) {
        out += `@[${fullPath}]`;
      }
    } else if (node.type === 'slashCommand') {
      const name = String(node.attrs?.name || '').trim();
      if (name) {
        out += `/${name}`;
      }
    }
  }

  return out;
}

function serializeList(
  node: JSONContent,
  ordered: boolean,
  indentLevel: number
): string {
  const items = node.content ?? [];
  const startNum = ordered ? Math.max(1, Number(node.attrs?.start) || 1) : 1;
  const indent = '  '.repeat(indentLevel);
  const lines: string[] = [];

  items.forEach((item, idx) => {
    const prefix = ordered ? `${startNum + idx}. ` : '- ';
    const children = item.content ?? [];
    if (children.length === 0) {
      lines.push(`${indent}${prefix}`);
      return;
    }

    const firstChild = children[0];
    if (firstChild.type === 'paragraph') {
      lines.push(`${indent}${prefix}${serializeInlineNodes(firstChild.content)}`);
    } else {
      lines.push(`${indent}${prefix}${serializeBlock(firstChild, indentLevel + 1)}`);
    }

    for (let c = 1; c < children.length; c += 1) {
      const child = children[c];
      if (child.type === 'bulletList') {
        lines.push(serializeList(child, false, indentLevel + 1));
      } else if (child.type === 'orderedList') {
        lines.push(serializeList(child, true, indentLevel + 1));
      } else {
        const serialized = serializeBlock(child, indentLevel + 1);
        if (serialized) {
          lines.push(
            serialized
              .split('\n')
              .map((l) => `${indent}  ${l}`)
              .join('\n')
          );
        }
      }
    }
  });

  return lines.join('\n');
}

function serializeBlock(node: JSONContent, indentLevel = 0): string {
  switch (node.type) {
    case 'paragraph':
      return serializeInlineNodes(node.content);
    case 'bulletList':
      return serializeList(node, false, indentLevel);
    case 'orderedList':
      return serializeList(node, true, indentLevel);
    case 'blockquote': {
      const inner = (node.content ?? []).map((c) => serializeBlock(c, indentLevel)).join('\n');
      return inner
        .split('\n')
        .map((l) => (l ? `> ${l}` : '>'))
        .join('\n');
    }
    case 'codeBlock': {
      const lang = typeof node.attrs?.language === 'string' ? node.attrs.language : '';
      const raw = (node.content ?? []).map((n) => n.text ?? '').join('');
      return `\`\`\`${lang}\n${raw}\n\`\`\``;
    }
    default:
      return serializeInlineNodes(node.content);
  }
}

/**
 * Serialize a Tiptap JSONContent document back into clean plain Markdown text.
 */
export function tiptapDocToMarkdown(doc: JSONContent): string {
  const blocks = doc.content ?? [];
  if (blocks.length === 0) return '';
  if (
    blocks.length === 1 &&
    blocks[0].type === 'paragraph' &&
    (!blocks[0].content || blocks[0].content.length === 0)
  ) {
    return '';
  }

  return blocks.map((b) => serializeBlock(b, 0)).join('\n');
}

/**
 * Returns true if the document contains any client-intercepted slash command
 * (e.g. /compact, /plan, /swarm) that should be copied to the native composer.
 */
export function docHasCopyOnlySlashCommand(doc: JSONContent): boolean {
  const walk = (node: JSONContent): boolean => {
    if (node.type === 'slashCommand' && node.attrs?.requiresCopy === true) {
      return true;
    }
    if (Array.isArray(node.content)) {
      return node.content.some(walk);
    }
    return false;
  };
  return walk(doc);
}
