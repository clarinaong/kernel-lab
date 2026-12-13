import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(import.meta.url);
const cli = require.resolve('wasm-pack/run.js');
const mode = process.argv[2];
let args;
if (mode === 'build') {
  mkdirSync(new URL('../web/src/generated/wasm/', import.meta.url), {
    recursive: true,
  });
  args = [
    'build',
    'engine/wasm',
    '--target',
    'web',
    '--out-dir',
    '../../web/src/generated/wasm',
    '--locked',
  ];
} else if (mode === 'test') {
  args = ['test', '--headless', '--chrome'];
  if (process.env.CHROMEDRIVER) {
    args.push('--chromedriver', process.env.CHROMEDRIVER);
  }
  args.push('engine/wasm', '--locked');
} else {
  throw new Error('Usage: node scripts/wasm.mjs <build|test>');
}
const result = spawnSync(process.execPath, [cli, ...args], {
  cwd: root,
  stdio: 'inherit',
});
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);
if (mode === 'build') {
  const declarations = spawnSync(
    process.execPath,
    [
      require.resolve('typescript/bin/tsc'),
      '--noEmit',
      '--strict',
      '--lib',
      'ES2022,DOM,ESNext.Disposable',
      '--target',
      'ES2022',
      '--module',
      'ESNext',
      '--moduleResolution',
      'bundler',
      'scripts/wasm-types.ts',
    ],
    { cwd: root, stdio: 'inherit' },
  );
  if (declarations.error) throw declarations.error;
  process.exit(declarations.status ?? 1);
}
