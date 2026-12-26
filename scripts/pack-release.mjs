import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const manifest = JSON.parse(readFileSync(join(root, 'plugin.json'), 'utf8'));

const version = String(pkg.version || '').trim();
if (!version) {
  throw new Error('Missing version in package.json');
}
if (manifest.version !== version) {
  throw new Error(
    `Version mismatch: package.json has ${version} while plugin.json has ${manifest.version}`
  );
}

const pluginName = String(manifest.name || 'prompt-predictor').trim();
const stagedDir = join(root, 'dist', 'plugin');
if (!existsSync(join(stagedDir, 'plugin.json'))) {
  throw new Error(`Staged plugin not found at ${stagedDir}. Run "pnpm build" first.`);
}

const releaseDir = join(root, 'dist', 'release');
const tmpRoot = join(releaseDir, '_tmp');
const bundleRoot = join(tmpRoot, pluginName);
const archiveName = `${pluginName}-v${version}.zip`;
const archivePath = join(releaseDir, archiveName);

rmSync(releaseDir, { recursive: true, force: true });
mkdirSync(bundleRoot, { recursive: true });
cpSync(stagedDir, bundleRoot, { recursive: true });

try {
  if (process.platform === 'win32') {
    // Use Windows built-in bsdtar (-a auto-selects ZIP by extension) to preserve POSIX forward slashes
    execFileSync('tar.exe', ['-a', '-cf', archivePath, '-C', tmpRoot, pluginName], {
      stdio: 'inherit'
    });
  } else {
    execFileSync('zip', ['-r', '-q', archivePath, pluginName], {
      cwd: tmpRoot,
      stdio: 'inherit'
    });
  }
} finally {
  rmSync(tmpRoot, { recursive: true, force: true });
}

const zipBytes = readFileSync(archivePath);
const sha256 = createHash('sha256').update(zipBytes).digest('hex');
const sumsPath = join(releaseDir, 'SHA256SUMS.txt');
writeFileSync(sumsPath, `${sha256}  ${archiveName}\n`, 'utf8');

const sizeKb = (statSync(archivePath).size / 1024).toFixed(1);
console.log(`Packed release archive: ${archivePath} (${sizeKb} KB)`);
console.log(`SHA-256: ${sha256}`);
