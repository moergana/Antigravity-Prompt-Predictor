import { mergeAttributes, Node, type Editor } from '@tiptap/core';

export const FileMentionNode = Node.create({
  name: 'fileMention',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      label: { default: '' },
      relativePath: { default: '' },
      fullPath: { default: '' },
      kind: { default: 'file' }
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-file-mention]' }];
  },

  renderHTML({ node, HTMLAttributes }) {
    const label = String(node.attrs.label || node.attrs.relativePath || '');
    const relativePath = String(node.attrs.relativePath || node.attrs.fullPath || label);
    const kind = node.attrs.kind === 'dir' ? 'dir' : 'file';
    return [
      'span',
      mergeAttributes(HTMLAttributes, {
        'data-file-mention': 'true',
        'data-kind': kind,
        class: `pp-chip pp-chip-file${kind === 'dir' ? ' is-dir' : ''}`,
        title: relativePath,
        contenteditable: 'false'
      }),
      `@${label}`
    ];
  },

  renderText({ node }) {
    const fullPath = String(node.attrs.fullPath || node.attrs.relativePath || node.attrs.label || '');
    return fullPath ? `@[${fullPath}]` : '';
  }
});

export const SlashCommandNode = Node.create({
  name: 'slashCommand',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      name: { default: '' },
      kind: { default: 'skill' },
      requiresCopy: { default: false }
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-slash-command]' }];
  },

  renderHTML({ node, HTMLAttributes }) {
    const name = String(node.attrs.name || '');
    const requiresCopy = Boolean(node.attrs.requiresCopy);
    return [
      'span',
      mergeAttributes(HTMLAttributes, {
        'data-slash-command': 'true',
        'data-requires-copy': requiresCopy ? 'true' : 'false',
        class: `pp-chip pp-chip-slash${requiresCopy ? ' is-copy-only' : ''}`,
        title: requiresCopy
          ? `/${name}（客户端内置快捷命令，建议复制粘贴到原生输入框执行）`
          : `/${name}（Antigravity Skill，可直接发送）`,
        contenteditable: 'false'
      }),
      `/${name}`
    ];
  },

  renderText({ node }) {
    const name = String(node.attrs.name || '');
    return name ? `/${name}` : '';
  }
});

export interface ActiveEditorTrigger {
  type: 'file' | 'slash';
  query: string;
  from: number;
  to: number;
}

/**
 * Inspect the live selection in Tiptap to detect whether the user is currently
 * typing an `@file` or `/command` query immediately before the caret.
 */
export function detectActiveTrigger(editor: Editor): ActiveEditorTrigger | null {
  const { selection } = editor.state;
  if (!selection.empty) return null;

  const { $from } = selection;
  if ($from.parent.type.name === 'codeBlock') return null;

  // Skip when typing inside inline code mark
  if ($from.marks().some((m) => m.type.name === 'code')) return null;

  // Read plain text in the current textblock up to the caret, representing inline atoms as spaces
  const textBefore = $from.parent.textBetween(0, $from.parentOffset, undefined, ' ');

  // Detect `@query` preceded by start of block or whitespace/punctuation
  const fileMatch = textBefore.match(/(?:^|[\s(（\[【，。、])@([^\s@]*)$/);
  if (fileMatch) {
    const query = fileMatch[1];
    const triggerLen = query.length + 1; // `@` + query
    return {
      type: 'file',
      query,
      from: selection.from - triggerLen,
      to: selection.from
    };
  }

  // Detect `/query` preceded by start of block or whitespace
  const slashMatch = textBefore.match(/(?:^|\s)\/([^\s/]*)$/);
  if (slashMatch) {
    const query = slashMatch[1];
    const triggerLen = query.length + 1; // `/` + query
    return {
      type: 'slash',
      query,
      from: selection.from - triggerLen,
      to: selection.from
    };
  }

  return null;
}
