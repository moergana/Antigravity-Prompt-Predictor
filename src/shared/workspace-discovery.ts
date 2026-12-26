import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import type {
  ListSlashItemsPayload,
  SearchFilesPayload,
  SlashCommandItem,
  SlashItemSource,
  WorkspaceFileItem
} from './types.js';
import { resolveAntigravityRoot } from './antigravity-meta.js';

const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'out',
  '.next',
  '.nuxt',
  '.svelte-kit',
  '.turbo',
  '.cache',
  '.parcel-cache',
  '.venv',
  'venv',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  'target',
  '.gradle',
  'coverage',
  '.idea',
  '.vscode',
  '.DS_Store'
]);

const FILE_INDEX_TTL_MS = 15_000;
const SLASH_CACHE_TTL_MS = 30_000;
const MAX_INDEXED_ENTRIES = 2800;
const MAX_WALK_DEPTH = 7;

interface FileIndexCacheEntry {
  createdAt: number;
  entries: WorkspaceFileItem[];
}

interface SlashCacheEntry {
  createdAt: number;
  items: SlashCommandItem[];
}

const fileIndexCache = new Map<string, FileIndexCacheEntry>();
const slashItemsCache = new Map<string, SlashCacheEntry>();

const BUILTIN_SLASH_COMMANDS: ReadonlyArray<SlashCommandItem> = [
  {
    name: 'plan',
    description: '制定分步执行计划后再实施复杂任务',
    kind: 'command',
    source: 'command',
    sourceLabel: '内置命令',
    requiresCopy: true
  },
  {
    name: 'grill-me',
    description: '通过交互式追问对齐方案与关键设计决策',
    kind: 'command',
    source: 'command',
    sourceLabel: '内置命令',
    requiresCopy: true
  },
  {
    name: 'goal',
    description: '开启长时目标模式，持续推进直至完全达成目标',
    kind: 'command',
    source: 'command',
    sourceLabel: '内置命令',
    requiresCopy: true
  },
  {
    name: 'boost',
    description: '开启深度思考、多视角分析与严格验证模式',
    kind: 'command',
    source: 'command',
    sourceLabel: '内置命令',
    requiresCopy: true
  },
  {
    name: 'compact',
    description: '压缩并总结当前对话上下文以释放窗口空间',
    kind: 'command',
    source: 'command',
    sourceLabel: '内置命令',
    requiresCopy: true
  },
  {
    name: 'browser',
    description: '启动内置浏览器进行网页浏览或交互操作',
    kind: 'command',
    source: 'command',
    sourceLabel: '内置命令',
    requiresCopy: true
  },
  {
    name: 'schedule',
    description: '设置定时提醒或周期性自动化任务',
    kind: 'command',
    source: 'command',
    sourceLabel: '内置命令',
    requiresCopy: true
  },
  {
    name: 'teamwork',
    description: '协调多智能体团队并行推进大型项目',
    kind: 'command',
    source: 'command',
    sourceLabel: '内置命令',
    requiresCopy: true
  },
  {
    name: 'swarm',
    description: '拉起共享留言板的多 Agent 协作蜂群',
    kind: 'command',
    source: 'command',
    sourceLabel: '内置命令',
    requiresCopy: true
  },
  {
    name: 'learn',
    description: '把当前对话总结的最佳实践持久化为规则或技能',
    kind: 'command',
    source: 'command',
    sourceLabel: '内置命令',
    requiresCopy: true
  },
  {
    name: 'plugin',
    description: '管理、安装或创建 Antigravity 插件',
    kind: 'command',
    source: 'command',
    sourceLabel: '内置命令',
    requiresCopy: true
  },
  {
    name: 'theme',
    description: '定制或切换 Antigravity 界面主题配色',
    kind: 'command',
    source: 'command',
    sourceLabel: '内置命令',
    requiresCopy: true
  }
];

function toForwardSlashes(p: string): string {
  return p.replace(/\\/g, '/');
}

function indexWorkspaceFiles(cwd: string): WorkspaceFileItem[] {
  const rootDir = resolve(cwd);
  if (!existsSync(rootDir)) return [];

  const cached = fileIndexCache.get(rootDir);
  if (cached && Date.now() - cached.createdAt < FILE_INDEX_TTL_MS) {
    return cached.entries;
  }

  const entries: WorkspaceFileItem[] = [];
  const queue: Array<{ absDir: string; relDir: string; depth: number }> = [
    { absDir: rootDir, relDir: '', depth: 0 }
  ];

  while (queue.length > 0 && entries.length < MAX_INDEXED_ENTRIES) {
    const current = queue.shift()!;
    let dirents;
    try {
      dirents = readdirSync(current.absDir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const dirent of dirents) {
      if (entries.length >= MAX_INDEXED_ENTRIES) break;
      const name = dirent.name;
      if (!name || name === '.' || name === '..') continue;
      if (dirent.isDirectory() && IGNORED_DIRS.has(name)) continue;

      const relPath = current.relDir ? `${current.relDir}/${name}` : name;
      const absPath = join(current.absDir, name);

      if (dirent.isDirectory()) {
        entries.push({
          name,
          relativePath: relPath,
          fullPath: absPath,
          kind: 'dir'
        });
        if (current.depth < MAX_WALK_DEPTH) {
          queue.push({ absDir: absPath, relDir: relPath, depth: current.depth + 1 });
        }
      } else if (dirent.isFile() || dirent.isSymbolicLink()) {
        const ext = extname(name).toLowerCase();
        entries.push({
          name,
          relativePath: relPath,
          fullPath: absPath,
          kind: 'file',
          ...(ext ? { ext } : {})
        });
      }
    }
  }

  fileIndexCache.set(rootDir, { createdAt: Date.now(), entries });
  if (fileIndexCache.size > 12) {
    const oldest = fileIndexCache.keys().next().value;
    if (oldest) fileIndexCache.delete(oldest);
  }
  return entries;
}

function subsequenceScore(needle: string, haystack: string): number {
  let ni = 0;
  let score = 0;
  let consecutive = 0;
  for (let hi = 0; hi < haystack.length && ni < needle.length; hi += 1) {
    if (haystack[hi] === needle[ni]) {
      ni += 1;
      consecutive += 1;
      score += 10 + consecutive * 4;
    } else {
      consecutive = 0;
    }
  }
  return ni === needle.length ? score : -1;
}

function scoreFileEntry(entry: WorkspaceFileItem, queryLower: string): number {
  const nameLower = entry.name.toLowerCase();
  const relLower = toForwardSlashes(entry.relativePath).toLowerCase();
  const depth = relLower.split('/').length;
  const kindBonus = entry.kind === 'file' ? 20 : 0;

  if (!queryLower) {
    // Prefer top-level files first when query is empty
    return 1000 - depth * 45 + kindBonus;
  }

  if (nameLower === queryLower) return 2200 + kindBonus - depth * 5;
  if (nameLower.startsWith(queryLower)) return 1800 + kindBonus - depth * 8 - nameLower.length;
  if (nameLower.includes(queryLower)) return 1400 + kindBonus - depth * 10 - nameLower.indexOf(queryLower);
  if (relLower.includes(queryLower)) return 1050 + kindBonus - depth * 10 - relLower.indexOf(queryLower);

  const sub = subsequenceScore(queryLower, relLower);
  if (sub >= 0) return 500 + sub + kindBonus - depth * 12;
  return -1;
}

/**
 * Search files and folders inside a workspace directory for `@` mention completion.
 */
export function searchWorkspaceFiles(
  cwd: string,
  query = '',
  limit = 24
): SearchFilesPayload {
  const cleanCwd = cwd.trim();
  if (!cleanCwd || !existsSync(cleanCwd)) {
    return { cwd: cleanCwd, items: [] };
  }

  const all = indexWorkspaceFiles(cleanCwd);
  const queryLower = query.trim().toLowerCase().replace(/\\/g, '/');
  const maxResults = Math.max(1, Math.min(50, limit));

  const scored: Array<{ item: WorkspaceFileItem; score: number }> = [];
  for (const item of all) {
    const score = scoreFileEntry(item, queryLower);
    if (score >= 0) {
      scored.push({ item, score });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.item.relativePath.localeCompare(b.item.relativePath);
  });

  return {
    cwd: cleanCwd,
    items: scored.slice(0, maxResults).map((s) => s.item)
  };
}

interface ParsedSkillFrontmatter {
  name?: string;
  description?: string;
  disableSlashCommand?: boolean;
}

/**
 * Lightweight YAML frontmatter parser for SKILL.md files (handles single-line,
 * quoted, and folded/literal multiline `>-` / `|` blocks).
 */
export function parseSkillFrontmatter(markdown: string): ParsedSkillFrontmatter {
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) return {};

  const lines = match[1].split(/\r?\n/);
  const result: ParsedSkillFrontmatter = {};
  let currentKey: 'name' | 'description' | null = null;
  let multilineParts: string[] = [];

  const flushMultiline = () => {
    if (currentKey === 'description' && multilineParts.length > 0) {
      result.description = multilineParts.join(' ').replace(/\s+/g, ' ').trim();
    }
    currentKey = null;
    multilineParts = [];
  };

  for (const rawLine of lines) {
    if (currentKey && (/^\s+/.test(rawLine) || rawLine.trim() === '')) {
      const trimmed = rawLine.trim();
      if (trimmed) multilineParts.push(trimmed);
      continue;
    }
    flushMultiline();

    const kv = rawLine.match(/^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/);
    if (!kv) continue;
    const key = kv[1].toLowerCase();
    const rawVal = kv[2].trim();

    if (key === 'disable-slash-command') {
      result.disableSlashCommand = rawVal.toLowerCase() === 'true';
      continue;
    }

    if (key === 'name' || key === 'description') {
      if (rawVal === '>' || rawVal === '>-' || rawVal === '|' || rawVal === '|-') {
        currentKey = key;
        multilineParts = [];
      } else {
        const unquoted = rawVal.replace(/^['"]|['"]$/g, '').trim();
        if (key === 'name') result.name = unquoted;
        else result.description = unquoted;
      }
    }
  }
  flushMultiline();
  return result;
}

function collectSkillsFromDir(
  skillsRoot: string,
  source: SlashItemSource,
  sourceLabel: string,
  into: Map<string, SlashCommandItem>,
  maxDepth = 2
): void {
  if (!existsSync(skillsRoot)) return;

  const walk = (dir: string, depth: number) => {
    const skillMdPath = join(dir, 'SKILL.md');
    if (existsSync(skillMdPath)) {
      try {
        const raw = readFileSync(skillMdPath, 'utf8');
        const fm = parseSkillFrontmatter(raw);
        if (fm.disableSlashCommand) return;
        const name = (fm.name || '').trim();
        if (name && !into.has(name.toLowerCase())) {
          const desc = (fm.description || '').replace(/\s+/g, ' ').trim();
          into.set(name.toLowerCase(), {
            name,
            description: desc.length > 120 ? `${desc.slice(0, 120)}…` : desc,
            kind: 'skill',
            source,
            sourceLabel,
            requiresCopy: false
          });
        }
      } catch {
        // Ignore unreadable SKILL.md
      }
      return;
    }

    if (depth >= maxDepth) return;
    let dirents;
    try {
      dirents = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const dirent of dirents) {
      const childPath = join(dir, dirent.name);
      let isDir = dirent.isDirectory();
      if (!isDir && dirent.isSymbolicLink()) {
        try {
          isDir = statSync(childPath).isDirectory();
        } catch {
          isDir = false;
        }
      }
      if (isDir) {
        walk(childPath, depth + 1);
      }
    }
  };

  walk(skillsRoot, 0);
}

function collectWorkspaceSkillRoots(cwd?: string, homeDirPath?: string): string[] {
  if (!cwd?.trim() || !existsSync(cwd.trim())) return [];
  const roots: string[] = [];
  const resolvedHome = homeDirPath ? resolve(homeDirPath).toLowerCase() : '';
  let cursor = resolve(cwd.trim());

  for (let i = 0; i < 6; i += 1) {
    // Stop before entering homeDir itself (~/.agents/skills is scanned as global user skills)
    if (resolvedHome && cursor.toLowerCase() === resolvedHome) break;
    for (const folder of ['.agents', '.agent']) {
      const candidate = join(cursor, folder, 'skills');
      if (existsSync(candidate)) roots.push(candidate);
    }
    if (existsSync(join(cursor, '.git'))) break;
    const parent = dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }
  return roots;
}

export interface DiscoverSlashOptions {
  cwd?: string;
  homeDir?: string;
  antigravityRoot?: string;
}

/**
 * Discover available Antigravity skills (workspace, user global, installed plugins,
 * built-in) plus client slash commands for `/` completion.
 */
export function listSlashItems(
  query = '',
  options: DiscoverSlashOptions = {}
): ListSlashItemsPayload {
  const home = options.homeDir ?? homedir();
  const agyRoot = options.antigravityRoot ?? resolveAntigravityRoot();
  const cwdKey = options.cwd ? resolve(options.cwd) : '';
  const cacheKey = `${cwdKey}|${home}|${agyRoot}`;

  let allItems: SlashCommandItem[];
  const cached = slashItemsCache.get(cacheKey);
  if (cached && Date.now() - cached.createdAt < SLASH_CACHE_TTL_MS) {
    allItems = cached.items;
  } else {
    const byName = new Map<string, SlashCommandItem>();

    // 1. Workspace skills (highest priority)
    for (const wsRoot of collectWorkspaceSkillRoots(options.cwd, homedir())) {
      collectSkillsFromDir(wsRoot, 'workspace', '工作区 Skill', byName, 2);
    }

    // 2. User global skills (~/.agents/skills and ~/.gemini/config/skills)
    collectSkillsFromDir(join(home, '.agents', 'skills'), 'user', '全局 Skill', byName, 2);
    collectSkillsFromDir(join(home, '.gemini', 'config', 'skills'), 'user', '全局 Skill', byName, 2);

    // 3. Installed plugin skills (~/.gemini/config/plugins/<plugin>/skills)
    const pluginsRoot = join(home, '.gemini', 'config', 'plugins');
    if (existsSync(pluginsRoot)) {
      try {
        for (const entry of readdirSync(pluginsRoot, { withFileTypes: true })) {
          if (!entry.isDirectory()) continue;
          const skillsDir = join(pluginsRoot, entry.name, 'skills');
          if (existsSync(skillsDir)) {
            collectSkillsFromDir(skillsDir, 'plugin', `插件 · ${entry.name}`, byName, 3);
          }
        }
      } catch {
        // Ignore
      }
    }

    // 4. Built-in skills (~/.gemini/antigravity/builtin/skills)
    collectSkillsFromDir(join(agyRoot, 'builtin', 'skills'), 'builtin', '内置 Skill', byName, 2);

    // 5. Built-in Antigravity client slash commands
    for (const cmd of BUILTIN_SLASH_COMMANDS) {
      const key = cmd.name.toLowerCase();
      if (!byName.has(key)) {
        byName.set(key, cmd);
      }
    }

    const sourceOrder: Record<SlashItemSource, number> = {
      workspace: 0,
      user: 1,
      command: 2,
      builtin: 3,
      plugin: 4
    };

    allItems = Array.from(byName.values()).sort((a, b) => {
      const orderDiff = sourceOrder[a.source] - sourceOrder[b.source];
      if (orderDiff !== 0) return orderDiff;
      return a.name.localeCompare(b.name);
    });

    slashItemsCache.set(cacheKey, { createdAt: Date.now(), items: allItems });
  }

  const q = query.trim().toLowerCase().replace(/^\/+/, '');
  if (!q) {
    return { cwd: options.cwd, items: allItems };
  }

  const scored = allItems
    .map((item) => {
      const nameLower = item.name.toLowerCase();
      const descLower = item.description.toLowerCase();
      let score = -1;
      if (nameLower === q) score = 2000;
      else if (nameLower.startsWith(q)) score = 1500 - nameLower.length;
      else if (nameLower.includes(q)) score = 1100 - nameLower.indexOf(q);
      else if (descLower.includes(q)) score = 700;
      else {
        const sub = subsequenceScore(q, nameLower);
        if (sub >= 0) score = 400 + sub;
      }
      return { item, score };
    })
    .filter((x) => x.score >= 0)
    .sort((a, b) => (b.score !== a.score ? b.score - a.score : a.item.name.localeCompare(b.item.name)));

  return {
    cwd: options.cwd,
    items: scored.map((s) => s.item)
  };
}
