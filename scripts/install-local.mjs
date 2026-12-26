import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const stagedDir = resolve(root, 'dist/plugin');
const targetDir = join(homedir(), '.gemini', 'config', 'plugins', 'prompt-predictor');

if (!existsSync(stagedDir)) {
  console.error(`Staged plugin bundle not found at ${stagedDir}. Run "pnpm build" first.`);
  process.exit(1);
}

// Overwrite files in-place without deleting targetDir itself so Windows file
// watchers held by a running Antigravity App do not fail with EPERM.
mkdirSync(targetDir, { recursive: true });
cpSync(stagedDir, targetDir, { recursive: true, force: true });

console.log(`Synced prompt-predictor plugin in-place to: ${targetDir}`);
