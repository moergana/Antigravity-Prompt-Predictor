import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const stageDir = resolve(root, 'dist/plugin');

rmSync(stageDir, { recursive: true, force: true });
mkdirSync(stageDir, { recursive: true });

const filesToCopy = [
  'plugin.json',
  'mcp_config.json',
  'hooks.json',
  'README.md',
  'LICENSE',
  'assets',
  'dist/hook',
  'dist/server',
  'dist/ui'
];

for (const rel of filesToCopy) {
  const src = resolve(root, rel);
  const dest = resolve(stageDir, rel);
  cpSync(src, dest, { recursive: true });
}

console.log(`Staged clean Antigravity plugin bundle at: ${stageDir}`);
