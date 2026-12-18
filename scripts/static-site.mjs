import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const source = fileURLToPath(new URL('../', import.meta.url));
const args = process.argv.slice(2);
assert.equal(
  args.length,
  4,
  'Usage: node scripts/static-site.mjs --base / --port 4174',
);
assert.equal(args[0], '--base');
assert.equal(args[2], '--port');
const base = args[1];
const port = Number(args[3]);
assert(
  /^\/(?:[a-z0-9-]+\/)*$/.test(base),
  'Use a root or directory deployment base.',
);
assert(Number.isInteger(port) && port > 0 && port < 65536, 'Invalid port.');

const pkg = JSON.parse(readFileSync(join(source, 'package.json'), 'utf8'));
const npm = process.env.npm_execpath;
assert(
  npm,
  'Run through npm run test:static so the pinned npm executable is available.',
);
assert.equal(
  process.versions.node,
  pkg.engines.node,
  'Use the pinned Node version.',
);
assert.equal(
  execFileSync(process.execPath, [npm, '--version'], {
    encoding: 'utf8',
  }).trim(),
  pkg.engines.npm,
  'Use the pinned npm version.',
);
const rust = /channel = "([^"]+)"/.exec(
  readFileSync(join(source, 'rust-toolchain.toml'), 'utf8'),
)[1];
assert(
  execFileSync('rustc', ['--version'], {
    cwd: source,
    encoding: 'utf8',
  }).startsWith(`rustc ${rust} `),
  'Use the pinned Rust version.',
);

// Copy current source files, including staged edits, but no ignored generated
// bindings, node_modules, Cargo targets, or frontend output from the checkout.
const scratch = mkdtempSync(join(tmpdir(), 'kernellab-static-'));
const files = execFileSync(
  'git',
  ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
  { cwd: source, encoding: 'utf8' },
)
  .split('\0')
  .filter(Boolean);
for (const file of new Set(files)) {
  mkdirSync(dirname(join(scratch, file)), { recursive: true });
  copyFileSync(join(source, file), join(scratch, file));
}
const env = {
  ...process.env,
  CARGO_TARGET_DIR: join(scratch, 'target'),
  // Lifecycle hooks are essential: prebuild must generate WASM before tsc/Vite.
  npm_config_ignore_scripts: 'false',
};
function run(command, argv) {
  execFileSync(command, argv, { cwd: scratch, env, stdio: 'inherit' });
}
console.log(`Clean static build: ${scratch} (base ${base})`);
run(process.execPath, [npm, 'ci']);
const require = createRequire(join(scratch, 'package.json'));
assert.equal(
  execFileSync(
    process.execPath,
    [require.resolve('wasm-pack/run.js'), '--version'],
    { cwd: scratch, env, encoding: 'utf8' },
  ).trim(),
  `wasm-pack ${pkg.devDependencies['wasm-pack']}`,
);
run(process.execPath, [
  npm,
  'run',
  'build',
  '--workspace',
  'web',
  '--',
  '--base',
  base,
]);

const output = join(scratch, 'web/dist');
function inventory(directory, prefix = '') {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const name = `${prefix}${entry.name}`;
    assert(!entry.isSymbolicLink(), `Unexpected output symlink: ${name}`);
    return entry.isDirectory()
      ? inventory(join(directory, entry.name), `${name}/`)
      : [name];
  });
}
const assets = inventory(output).sort();
for (const file of assets) {
  assert(
    /^(?:index\.html|favicon\.svg|theme\.js|\.vite\/manifest\.json|font-licenses\/[^/]+\.txt|assets\/[^/]+\.(?:js|css|wasm|woff2))$/.test(
      file,
    ),
    `Unexpected production file: ${file}`,
  );
  assert(
    !/(?:fixture|benchmark|harness|report|contracts)/i.test(file),
    `Development output leaked: ${file}`,
  );
}
const manifest = JSON.parse(
  readFileSync(join(output, '.vite/manifest.json'), 'utf8'),
);
assert(manifest['index.html']?.isEntry);
assert(manifest['src/validation/client.ts']?.isEntry);
assert(Object.values(manifest).some((entry) => entry.isWorkerEntry));
for (const entry of Object.values(manifest)) {
  assert(assets.includes(entry.file), `Missing manifest asset: ${entry.file}`);
  for (const asset of [...(entry.assets ?? []), ...(entry.css ?? [])])
    assert(assets.includes(asset), `Missing linked asset: ${asset}`);
}
assert(
  assets.some((file) => file.endsWith('.wasm')),
  'Missing WASM binary.',
);
assert(assets.includes('theme.js'), 'Missing theme bootstrap.');
console.log(`Production inventory (${output}):\n${assets.join('\n')}`);

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};
// An ordinary file server: one mount, directory index, no SPA fallback or APIs.
const server = createServer((request, response) => {
  try {
    if (!['GET', 'HEAD'].includes(request.method)) {
      response.writeHead(405).end();
      return;
    }
    const path = decodeURIComponent(
      new URL(request.url, 'http://localhost').pathname,
    );
    const relative = path.startsWith(base) ? path.slice(base.length) : null;
    if (
      relative === null ||
      relative
        .split('/')
        .some((part) => part === '..' || part.startsWith('.')) ||
      relative.includes('\\')
    ) {
      response.writeHead(404).end();
      return;
    }
    const file = join(
      output,
      relative.endsWith('/') || relative === ''
        ? `${relative}index.html`
        : relative,
    );
    if (!statSync(file, { throwIfNoEntry: false })?.isFile()) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, {
      'Content-Type': mime[extname(file)] ?? 'application/octet-stream',
    });
    response.end(request.method === 'HEAD' ? undefined : readFileSync(file));
  } catch {
    response.writeHead(400).end();
  }
});
server.listen(port, '127.0.0.1', () =>
  console.log(`Static output ready at http://127.0.0.1:${port}${base}`),
);
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, () => {
    server.close();
    server.closeAllConnections();
  });
