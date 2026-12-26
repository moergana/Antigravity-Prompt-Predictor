import { build } from 'esbuild';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
mkdirSync(resolve(root, 'dist/server'), { recursive: true });
mkdirSync(resolve(root, 'dist/hook'), { recursive: true });

const common = {
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  sourcemap: false,
  logLevel: 'info',
  banner: {
    // Allow CJS dependencies bundled inside ESM to resolve Node built-ins cleanly
    js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);"
  }
};

await Promise.all([
  build({
    ...common,
    entryPoints: [resolve(root, 'src/server/mcp-server.ts')],
    outfile: resolve(root, 'dist/server/mcp-server.mjs')
  }),
  build({
    ...common,
    entryPoints: [resolve(root, 'src/hook/on-stop.ts')],
    outfile: resolve(root, 'dist/hook/on-stop.mjs')
  })
]);
