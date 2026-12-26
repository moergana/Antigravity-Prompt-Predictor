import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  listSlashItems,
  parseSkillFrontmatter,
  searchWorkspaceFiles
} from '../src/shared/workspace-discovery.js';

const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('workspace-discovery (@ files & / slash items)', () => {
  it('searches workspace files while ignoring node_modules and .git and ranking filename matches first', () => {
    const ws = createTempDir('pp-ws-');
    mkdirSync(join(ws, 'src', 'components'), { recursive: true });
    mkdirSync(join(ws, 'node_modules', 'pkg'), { recursive: true });
    mkdirSync(join(ws, '.git', 'objects'), { recursive: true });

    writeFileSync(join(ws, 'HANDOFF.md'), '# Handoff', 'utf8');
    writeFileSync(join(ws, 'src', 'App.vue'), '<template/>', 'utf8');
    writeFileSync(join(ws, 'src', 'components', 'DraftEditor.vue'), '<template/>', 'utf8');
    writeFileSync(join(ws, 'node_modules', 'pkg', 'DraftEditor.vue'), 'ignored', 'utf8');
    writeFileSync(join(ws, '.git', 'HEAD'), 'ignored', 'utf8');

    const all = searchWorkspaceFiles(ws, '');
    expect(all.items.some((i) => i.relativePath.includes('node_modules'))).toBe(false);
    expect(all.items.some((i) => i.relativePath.includes('.git'))).toBe(false);
    expect(all.items.some((i) => i.name === 'HANDOFF.md')).toBe(true);

    const matched = searchWorkspaceFiles(ws, 'draft');
    expect(matched.items[0]?.name).toBe('DraftEditor.vue');
    expect(matched.items[0]?.relativePath).toBe('src/components/DraftEditor.vue');
  });

  it('parses multiline YAML skill frontmatter and respects disable-slash-command', () => {
    const fm = parseSkillFrontmatter(`---
name: my-custom-skill
description: >-
  First line of description
  and second line.
---
# Body`);
    expect(fm.name).toBe('my-custom-skill');
    expect(fm.description).toBe('First line of description and second line.');
    expect(fm.disableSlashCommand).toBeUndefined();

    const disabled = parseSkillFrontmatter(`---
name: hidden-skill
description: Hidden
disable-slash-command: true
---`);
    expect(disabled.disableSlashCommand).toBe(true);
  });

  it('discovers workspace, global, plugin skills with priority deduplication plus copy-only client commands', () => {
    const ws = createTempDir('pp-slash-ws-');
    const fakeHome = createTempDir('pp-slash-home-');
    const fakeAgy = join(fakeHome, '.gemini', 'antigravity');

    // Workspace skill (highest priority)
    mkdirSync(join(ws, '.agents', 'skills', 'deploy-app'), { recursive: true });
    writeFileSync(
      join(ws, '.agents', 'skills', 'deploy-app', 'SKILL.md'),
      '---\nname: deploy-app\ndescription: Workspace deploy workflow\n---\n',
      'utf8'
    );

    // User global skill with same name should be overridden by workspace skill
    mkdirSync(join(fakeHome, '.agents', 'skills', 'deploy-app'), { recursive: true });
    writeFileSync(
      join(fakeHome, '.agents', 'skills', 'deploy-app', 'SKILL.md'),
      '---\nname: deploy-app\ndescription: Global deploy workflow\n---\n',
      'utf8'
    );

    // Plugin skill + disabled builtin skill
    mkdirSync(join(fakeHome, '.gemini', 'config', 'plugins', 'demo', 'skills', 'audit'), {
      recursive: true
    });
    writeFileSync(
      join(fakeHome, '.gemini', 'config', 'plugins', 'demo', 'skills', 'audit', 'SKILL.md'),
      '---\nname: demo-audit\ndescription: Run audit\n---\n',
      'utf8'
    );
    mkdirSync(join(fakeAgy, 'builtin', 'skills', 'internal'), { recursive: true });
    writeFileSync(
      join(fakeAgy, 'builtin', 'skills', 'internal', 'SKILL.md'),
      '---\nname: internal-hidden\ndescription: Hidden\ndisable-slash-command: true\n---\n',
      'utf8'
    );

    const all = listSlashItems('', { cwd: ws, homeDir: fakeHome, antigravityRoot: fakeAgy });
    const deploy = all.items.find((i) => i.name === 'deploy-app');
    expect(deploy?.source).toBe('workspace');
    expect(deploy?.description).toBe('Workspace deploy workflow');
    expect(deploy?.requiresCopy).toBe(false);

    expect(all.items.some((i) => i.name === 'demo-audit' && i.source === 'plugin')).toBe(true);
    expect(all.items.some((i) => i.name === 'internal-hidden')).toBe(false);

    const compact = all.items.find((i) => i.name === 'compact');
    expect(compact?.kind).toBe('command');
    expect(compact?.requiresCopy).toBe(true);

    const filtered = listSlashItems('aud', { cwd: ws, homeDir: fakeHome, antigravityRoot: fakeAgy });
    expect(filtered.items.map((i) => i.name)).toEqual(['demo-audit']);
  });
});
