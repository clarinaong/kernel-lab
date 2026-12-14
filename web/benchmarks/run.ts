import process from 'node:process';
import os from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { chromium, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { preview } from 'vite';
import { options, matrix, statistics, recordedLimits } from './config.ts';
import type { CaseResult } from './browser.ts';
import {
  initialize,
  measureCase,
  cancellationProbes,
  dispose,
} from './browser.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const web = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(import.meta.url);
if (process.argv.includes('--help')) {
  console.log(
    'Usage: npm run bench:browser -- [--smoke | --stress] [--warmups=3] [--repetitions=10] [--timeout-ms=30000] [--baseline-ms=1000] [--case=substring] [--trace-cpu-size=20]\nDefault sizes: CPU 1,000; memory 10,000. Stress is explicitly opt-in: CPU 10,000; memory 100,000. Smoke defaults to 0 warm-ups and 1 repetition. Results and partial failures stay in ignored target/browser-benchmarks. No engine limits are overridden.',
  );
  process.exit(0);
}
const config = options(process.argv.slice(2));
const planned = matrix(config.profile, config.traceCpuSize);
const selected = planned.cases.filter(
  (c) => !config.filter || c.id.includes(config.filter),
);
if (!selected.length) throw new Error('Case filter selected no cases.');
const startedAt = new Date().toISOString();
const output = fileURLToPath(
  new URL(
    `../../target/browser-benchmarks/${startedAt.replace(/[:.]/g, '-')}-${config.profile}.json`,
    import.meta.url,
  ),
);
mkdirSync(
  fileURLToPath(new URL('../../target/browser-benchmarks/', import.meta.url)),
  { recursive: true },
);
function version(command: string, args: string[]) {
  const r = spawnSync(command, args, { cwd: root, encoding: 'utf8' });
  return r.status === 0
    ? r.stdout.trim()
    : `unavailable: ${r.error?.message ?? r.stderr}`;
}
function build() {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(
      process.platform === 'win32' ? 'npm.cmd' : 'npm',
      ['run', 'build', '--workspace', 'web', '--', '--base', '/'],
      {
        cwd: root,
        stdio: 'inherit',
        shell: process.platform === 'win32',
        env: { ...process.env, npm_config_ignore_scripts: 'false' },
      },
    );
    child.once('error', reject);
    child.once('exit', (code) =>
      code === 0
        ? resolve()
        : reject(new Error(`Production build failed (${code}).`)),
    );
  });
}
async function interfaceProbe(page: Page) {
  await page.goto('/#/experiments');
  const theme = page.getByLabel('Theme', { exact: true });
  let start = performance.now();
  await theme.selectOption('dark');
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark');
  const idleControlMs = performance.now() - start;
  await page.getByLabel('Experiment module').selectOption('memory');
  await page.getByLabel('Experiment type').selectOption('sweep');
  await page.getByLabel('Workload source').selectOption('generated');
  await page.getByLabel('Seed', { exact: true }).fill('42');
  await page.getByLabel('Reference count', { exact: true }).fill('10000');
  await page.getByLabel('Page count', { exact: true }).fill('256');
  await page.getByLabel('Sweep start').fill('16');
  await page.getByLabel('Sweep end').fill('17');
  await page.getByLabel('FIFO', { exact: true }).uncheck();
  await page.getByLabel('LRU', { exact: true }).uncheck();
  await page.getByLabel('Optimal', { exact: true }).check();
  await page.getByRole('button', { name: 'Generate workload' }).click();
  const run = page.getByRole('button', { name: 'Run sweep', exact: true });
  await expect(run).toBeEnabled();
  await run.click();
  const running = page.getByText('Sweep running. Curves are incomplete.', {
    exact: true,
  });
  await expect(running).toBeVisible();
  await expect(page.getByLabel('Execution progress')).toContainText(
    'Preprocessing:',
  );
  const activeBefore = await running.isVisible();
  start = performance.now();
  await theme.selectOption('light');
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'light');
  const duringControlMs = performance.now() - start,
    activeAfter = await running.isVisible();
  if (
    await page
      .getByRole('button', { name: 'Cancel sweep', exact: true })
      .isVisible()
  )
    await page
      .getByRole('button', { name: 'Cancel sweep', exact: true })
      .click();
  await expect(run).toBeEnabled();
  return {
    control:
      'Theme native select and applied color-scheme; includes Playwright round trips and rendering',
    idleControlMs,
    duringControlMs,
    activeBefore,
    activeAfter,
    workload: {
      module: 'memory',
      pattern: 'uniform',
      seed: 42,
      references: 10000,
      pageCount: 256,
      policy: 'optimal',
      frames: [16, 17],
      outputMode: 'summary',
    },
    status:
      activeBefore && activeAfter
        ? 'exercised-during-execution'
        : 'execution-finished-during-control; overlap not guaranteed',
  };
}

const result: Record<string, unknown> = {
  formatVersion: 1,
  startedAt,
  status: 'running',
  configuration: config,
  arguments: process.argv.slice(2),
  methodology: {
    workerRequest:
      'performance.now immediately before executeCpu/executeMemory until the public client promise settles on the main thread. Includes communication, input/result serialization, validation, setup, cooperative task yields, execution and metrics. Not pure engine time. Generation, initialization validation, post-result signatures, later GC and statistics are excluded.',
    initialization:
      'Fresh worker creation through its first empty CPU validation response. Includes worker/WASM initialization, asset loading, validation and communication. First observation is separate; subsequent fresh-worker samples do not clear browser/OS caches.',
    responsiveness:
      '10 ms main-thread interval; nonnegative observed interval excess. Idle baseline before the matrix and before each case; per-request samples include one event-loop drain after settlement. Short requests may have no timer samples (null statistics, not zero).',
    quantiles:
      'Median averages the two middle samples for even counts. P95 is nearest rank ceil(0.95*n). Warm-ups are retained but excluded from measured summaries. Successful timings and rejection/timeout/failure timings are summarized separately.',
    cancellation:
      'cancelExecutions call until its promise settles; distinguish actual worker acknowledgement from forced disposal. Fresh runs and old progress are checked after every warm-up and measured cancellation.',
    progress:
      'Phase changes and final updates are immediate; other updates use the recorded worker interval. Short jobs may exceed 20 messages/second without violating phase-change reporting.',
    scope:
      'Local headless Chromium, release WASM, production bundle, no modified budgets. Machine-specific observations are not workload support guarantees or published performance claims.',
  },
  environment: {
    os: {
      platform: os.platform(),
      release: os.release(),
      architecture: os.arch(),
    },
    hardware: {
      cpuModels: [...new Set(os.cpus().map((c) => c.model))],
      logicalCpus: os.cpus().length,
      availableParallelism: os.availableParallelism(),
      hostTotalMemoryBytes: os.totalmem(),
    },
    tools: {
      node: process.version,
      npm: process.env.npm_config_user_agent ?? null,
      rustc: version('rustc', ['-Vv']),
      cargo: version('cargo', ['--version']),
      wasmPack: version(process.execPath, [
        require.resolve('wasm-pack/run.js'),
        '--version',
      ]),
      playwright: require('@playwright/test/package.json').version,
    },
    source: {
      head: version('git', ['rev-parse', 'HEAD']),
      dirty: version('git', ['status', '--porcelain']).length > 0,
      note: 'HEAD with dirty=true is not an exact source build identifier; the emitted WASM SHA-256 identifies the tested binary.',
    },
    build: {
      profile: 'wasm-pack release, wasm-opt, Vite production',
      rustReleaseProfile:
        readFileSync(
          new URL('../../Cargo.toml', import.meta.url),
          'utf8',
        ).split('[profile.release]')[1] ?? 'Cargo release defaults',
      sdkRoot: process.env.SDKROOT ?? null,
      rustFlags: process.env.RUSTFLAGS ?? null,
      headless: true,
      customBrowserArguments: [],
    },
  },
  limits: {
    ...recordedLimits(
      readFileSync(
        new URL('../../engine/wasm/src/lib.rs', import.meta.url),
        'utf8',
      ),
      readFileSync(
        new URL('../src/validation/validation.worker.ts', import.meta.url),
        'utf8',
      ),
      readFileSync(
        new URL('../src/validation/client.ts', import.meta.url),
        'utf8',
      ),
    ),
    note: 'Read from the tested checkout; no budget override is provided. Policy work may reject workloads below count caps.',
  },
  selectedCases: selected.map((c) => c.id),
  unexecutedCases: planned.cases
    .filter((c) => !selected.includes(c))
    .map((c) => c.id),
  cases: [] as unknown[],
};
const persist = () => {
  const measured = new Set(
    (result.cases as { definition: { id: string } }[]).map(
      (c) => c.definition.id,
    ),
  );
  result.unexecutedCases = planned.cases
    .filter((c) => !measured.has(c.id))
    .map((c) => c.id);
  writeFileSync(output, JSON.stringify(result, null, 2) + '\n');
};
persist();
let server: Awaited<ReturnType<typeof preview>> | undefined;
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
  await build();
  const manifest = JSON.parse(
    readFileSync(
      new URL('../dist/.vite/manifest.json', import.meta.url),
      'utf8',
    ),
  ) as Record<string, { file: string }>;
  server = await preview({
    configFile: false,
    root: web,
    base: '/',
    logLevel: 'error',
    preview: { host: '127.0.0.1', port: 0, strictPort: true },
  });
  const address = server.httpServer.address();
  if (!address || typeof address === 'string')
    throw new Error('Preview server has no TCP address.');
  const baseURL = `http://127.0.0.1:${address.port}`;
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    baseURL,
    serviceWorkers: 'block',
  });
  const page = await context.newPage();
  page.on('console', (message) => {
    if (message.text().startsWith('KERNELBENCH ')) console.log(message.text());
  });
  await page.goto('/#/');
  const files = readFileSync(
    new URL('../dist/.vite/manifest.json', import.meta.url),
    'utf8',
  );
  const wasmAsset = /assets\/[^"\s]+\.wasm/.exec(files)?.[0];
  // Vite's manifest does not always list the worker's WASM as a separate entry.
  const { readdirSync } = await import('node:fs');
  const wasmFile =
    wasmAsset ??
    `assets/${readdirSync(new URL('../dist/assets/', import.meta.url)).find((name) => name.endsWith('.wasm'))}`;
  result.binary = {
    file: wasmFile,
    sha256: createHash('sha256')
      .update(readFileSync(new URL(`../dist/${wasmFile}`, import.meta.url)))
      .digest('hex'),
  };
  result.browserVersion = browser.version();
  const usedIds = new Set(selected.map((c) => c.workloadId));
  const prepared = await page.evaluate(initialize, {
    url: new URL(manifest['src/validation/client.ts'].file, baseURL).href,
    options: config,
    workloads: planned.workloads.filter((w) => usedIds.has(w.id)),
  });
  result.preparation = {
    ...prepared,
    coldSamplesSummaryMs: statistics(prepared.coldSamplesMs),
    idleDelaySummaryMs: statistics(prepared.idleDelaysMs),
  };
  persist();
  const measurements: CaseResult[] = [];
  for (const definition of selected) {
    console.log(`Measuring ${definition.id}`);
    const measurement = await page.evaluate(measureCase, definition);
    measurements.push(measurement);
    const outcomes = Object.fromEntries(
      ['success', 'limit-rejection', 'timeout', 'failure'].map((status) => [
        status,
        statistics(
          measurement.samples
            .filter((s) => s.status === status)
            .map((s) => s.requestMs),
        ),
      ]),
    );
    (result.cases as unknown[]).push({
      ...measurement,
      status:
        new Set(measurement.samples.map((s) => s.status)).size === 1
          ? measurement.samples[0].status
          : 'mixed-outcomes',
      requestTimeMsByOutcome: outcomes,
      idleDelaySummaryMs: statistics(measurement.idleDelaysMs),
      executionDelaySummaryMs: statistics(
        measurement.samples.flatMap((s) => s.delaysMs),
      ),
      progress: measurement.samples.map((s) => ({
        count: s.progress.length,
        elapsedMs: s.requestMs,
        messagesPerSecond:
          s.requestMs > 0 ? (s.progress.length * 1000) / s.requestMs : null,
        gapsMs: s.progress.slice(1).map((p, i) => p.atMs - s.progress[i].atMs),
      })),
    });
    persist();
    console.log(`${definition.id}: ${JSON.stringify(outcomes)}`);
  }
  const pairs = [];
  for (const measurement of measurements.filter(
    (m) => m.definition.mode === 'trace',
  )) {
    const summary = measurements.find(
      (m) =>
        m.definition.mode === 'summary' &&
        m.definition.workloadId === measurement.definition.workloadId &&
        JSON.stringify(m.definition.algorithm) ===
          JSON.stringify(measurement.definition.algorithm),
    );
    const traceSig = measurement.samples.find(
        (s) => s.status === 'success',
      )?.signature,
      summarySig = summary?.samples.find(
        (s) => s.status === 'success',
      )?.signature;
    pairs.push({
      trace: measurement.definition.id,
      summary: summary?.definition.id ?? null,
      agreement:
        !traceSig || !summarySig
          ? 'not-comparable'
          : traceSig === summarySig
            ? 'equal'
            : 'different',
    });
  }
  result.traceSummaryAgreement = pairs;
  result.cancellation = await page.evaluate(cancellationProbes);
  await page.evaluate(dispose);
  const uiWarmups = [],
    uiSamples = [];
  for (let i = 0; i < config.warmups; i++)
    uiWarmups.push(await interfaceProbe(page));
  for (let i = 0; i < config.repetitions; i++)
    uiSamples.push(await interfaceProbe(page));
  result.interface = {
    warmups: uiWarmups,
    samples: uiSamples,
    idleControlSummaryMs: statistics(uiSamples.map((s) => s.idleControlMs)),
    duringControlSummaryMs: statistics(uiSamples.map((s) => s.duringControlMs)),
  };
  const cancellation = result.cancellation as {
    kind: string;
    warmup: boolean;
    cancellationMs: number;
    passed: boolean;
  }[];
  result.cancellationSummaryMs = Object.fromEntries(
    [...new Set(cancellation.map((p) => p.kind))].map((kind) => [
      kind,
      statistics(
        cancellation
          .filter((p) => p.kind === kind && !p.warmup)
          .map((p) => p.cancellationMs),
      ),
    ]),
  );
  const probesPass = (result.cancellation as { passed: boolean }[]).every(
    (p) => p.passed,
  );
  const failures =
    measurements.some(
      (m) =>
        m.deterministic === false ||
        m.samples.some((s) => ['failure', 'timeout'].includes(s.status)),
    ) ||
    pairs.some((p) => p.agreement === 'different') ||
    !probesPass ||
    uiSamples.some((s) => s.status !== 'exercised-during-execution');
  result.status = failures ? 'completed-with-failures' : 'completed';
  result.finishedAt = new Date().toISOString();
  persist();
  if (failures) process.exitCode = 1;
} catch (error) {
  result.status = 'harness-failure';
  result.error = error instanceof Error ? error.stack : String(error);
  result.finishedAt = new Date().toISOString();
  persist();
  process.exitCode = 1;
} finally {
  await browser?.close();
  if (server)
    await new Promise<void>((resolve, reject) =>
      server!.httpServer.close((error) => (error ? reject(error) : resolve())),
    );
  console.log(`Benchmark result: ${output}`);
}
