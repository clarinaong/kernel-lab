import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(import.meta.url);
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const mode = process.argv[2];
assert(['install', 'build'].includes(mode), 'Use install or build.');
assert.equal(
  process.versions.node.split('.')[0],
  pkg.engines.node.split('.')[0],
  'Select the project Node major in Vercel; patch versions are managed by Vercel.',
);
assert.equal(pkg.packageManager, `npm@${pkg.engines.npm}`);
console.log(`Deployment Node: ${process.version}; npm pin: ${pkg.engines.npm}`);

const env = {
  ...process.env,
  PATH: `${join(process.env.CARGO_HOME || join(homedir(), '.cargo'), 'bin')}${delimiter}${process.env.PATH}`,
};
function run(command, args) {
  execFileSync(command, args, { cwd: root, env, stdio: 'inherit' });
}
// npm's packageManager field alone does not select an exact npm release.
function npm(args) {
  run('npm', [
    'exec',
    '--yes',
    `--package=npm@${pkg.engines.npm}`,
    '--',
    'npm',
    ...args,
  ]);
}

if (mode === 'install') {
  npm(['--version']);
  npm(['ci', '--include=dev']);
} else {
  const rustup = spawnSync('rustup', ['--version'], { cwd: root, env });
  if (rustup.error?.code === 'ENOENT') {
    const scratch = mkdtempSync(join(tmpdir(), 'kernellab-rustup-'));
    try {
      const installer = join(scratch, 'rustup-init.sh');
      run('curl', [
        '--proto',
        '=https',
        '--tlsv1.2',
        '--fail',
        '--show-error',
        '--silent',
        '--location',
        'https://sh.rustup.rs',
        '--output',
        installer,
      ]);
      run('sh', [
        installer,
        '-y',
        '--no-modify-path',
        '--default-toolchain',
        'none',
      ]);
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  } else {
    if (rustup.error) throw rustup.error;
    assert.equal(rustup.status, 0, 'rustup failed.');
  }
  // With no toolchain argument, rustup reads channel/components/targets from TOML.
  run('rustup', ['toolchain', 'install', '--no-self-update']);
  run('rustc', ['--version']);

  // Explicitly run the pinned package's installer even if npm skipped postinstall.
  run(process.execPath, [require.resolve('wasm-pack/install.js')]);
  run(process.execPath, [require.resolve('wasm-pack/run.js'), '--version']);
  // The existing web prebuild builds WASM and checks its binding declarations.
  npm([
    'run',
    'build',
    '--workspace',
    'web',
    '--ignore-scripts=false',
    '--',
    '--base',
    '/',
  ]);
}
