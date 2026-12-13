import { execFileSync } from 'node:child_process';
import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { build } from 'vite';

type Reference = {
  kind: string;
  input: unknown;
  options: { outputMode: 'trace' | 'summary' } | null;
  expected: unknown;
};
const assets = new Map<string, string | Buffer>();
let references: Reference[];
test.beforeAll(async ({ baseURL }, info) => {
  if (!baseURL)
    throw new Error('Contract tests require the production server base URL.');
  const output = info.outputPath('native-contracts.json');
  execFileSync(
    'cargo',
    [
      'test',
      '--locked',
      '--package',
      'kernellab-core',
      '--test',
      'contract_reference',
    ],
    {
      cwd: fileURLToPath(new URL('../../../', import.meta.url)),
      env: { ...process.env, KERNELLAB_CONTRACT_OUTPUT: output },
      stdio: 'pipe',
    },
  );
  references = JSON.parse(readFileSync(output, 'utf8'));
  const result = await build({
    configFile: false,
    base: '/__contracts/',
    root: fileURLToPath(new URL('../../', import.meta.url)),
    publicDir: false,
    logLevel: 'error',
    build: {
      write: false,
      assetsInlineLimit: 0,
      rolldownOptions: {
        input: fileURLToPath(
          new URL('./fixtures/contracts.ts', import.meta.url),
        ),
        preserveEntrySignatures: 'exports-only',
        output: { entryFileNames: 'contracts.js' },
      },
    },
  });
  if (Array.isArray(result) || !('output' in result))
    throw new Error('Expected one fixture bundle');
  for (const item of result.output)
    assets.set(
      item.fileName,
      item.type === 'chunk' ? item.code : Buffer.from(item.source),
    );
});
test.beforeEach(async ({ page }) => {
  await page.route('**/__contracts/**', async (route) => {
    const name = new URL(route.request().url()).pathname.split(
      '/__contracts/',
    )[1];
    const body = assets.get(name);
    if (body === undefined) throw new Error(`Missing fixture: ${name}`);
    await route.fulfill({
      body,
      contentType: name.endsWith('.wasm')
        ? 'application/wasm'
        : 'application/javascript',
    });
  });
  await page.goto('./');
});
test('native outputs agree with one-shot WASM, multiple chunk sizes and production workers', async ({
  page,
  baseURL,
}) => {
  const manifest = JSON.parse(
    readFileSync(
      new URL('../../dist/.vite/manifest.json', import.meta.url),
      'utf8',
    ),
  );
  const workerUrl = new URL(manifest['src/validation/client.ts'].file, baseURL!)
    .href;
  const fixture = new URL('__contracts/contracts.js', new URL('/', baseURL!))
    .href;
  for (const [index, reference] of references.entries()) {
    const results = await page.evaluate(
      async ({ reference, fixture, workerUrl }) => {
        const { direct }: typeof import('./fixtures/contracts') = await import(
          fixture
        );
        const {
          ValidationWorkerClient,
        }: typeof import('../../src/validation/client') = await import(
          workerUrl
        );
        const client = new ValidationWorkerClient();
        try {
          const boundary = await direct(
            reference.kind,
            reference.input,
            reference.options,
          );
          let worker: unknown;
          switch (reference.kind) {
            case 'cpu':
              worker = await client.executeCpu(
                reference.input as never,
                reference.options!,
              );
              break;
            case 'memory':
              worker = await client.executeMemory(
                reference.input as never,
                reference.options!,
              );
              break;
            case 'generateCpu':
              worker = await client.generateCpu(reference.input as never);
              break;
            case 'generateCpuPreset':
              worker = await client.generateCpuPreset(reference.input as never);
              break;
            case 'generateMemory':
              worker = await client.generateMemory(reference.input as never);
              break;
            case 'generateMemoryPattern':
              worker = await client.generateMemoryPattern(
                reference.input as never,
              );
              break;
            case 'generateMemoryLocality':
              worker = await client.generateMemoryLocality(
                reference.input as never,
              );
              break;
          }
          return { boundary, worker };
        } finally {
          client.dispose();
        }
      },
      { reference, fixture, workerUrl },
    );
    if (reference.kind === 'cpu' || reference.kind === 'memory') {
      const boundary = results.boundary as {
        oneShot: unknown;
        chunks: unknown[];
      };
      expect(
        boundary.oneShot,
        `native case ${index}: ${reference.kind}`,
      ).toStrictEqual(reference.expected);
      for (const chunk of boundary.chunks)
        expect(chunk, `chunked native case ${index}`).toStrictEqual(
          reference.expected,
        );
    } else
      expect(results.boundary, `generator case ${index}`).toStrictEqual(
        reference.expected,
      );
    expect(results.worker, `worker native case ${index}`).toStrictEqual(
      reference.expected,
    );
  }
});
test('one-shot and chunked CPU entry points enforce the same input caps', async ({
  page,
  baseURL,
}) => {
  const fixture = new URL('__contracts/contracts.js', new URL('/', baseURL!))
    .href;
  const outcomes = await page.evaluate(async (fixture) => {
    const { direct }: typeof import('./fixtures/contracts') = await import(
      fixture
    );
    const outcomes = [];
    for (const outputMode of ['trace', 'summary'])
      for (const input of [
        {
          algorithm: { type: 'mlfq', timeQuantums: Array(65).fill(1) },
          processes: [],
          contextSwitchOverhead: 0,
        },
        {
          algorithm: { type: 'fcfs' },
          processes: Array.from({ length: 10001 }, (_, i) => ({
            id: `P${i}`,
            arrivalTime: 0,
            cpuBurst: 1,
          })),
          contextSwitchOverhead: 0,
        },
      ])
        for (const payload of [input, new Map(Object.entries(input))])
          outcomes.push(await direct('cpu', payload, { outputMode }));
    return outcomes;
  }, fixture);
  for (const result of outcomes) {
    const r = result as { oneShot: unknown; chunks: unknown[] };
    expect(r.oneShot).toStrictEqual({
      status: 'failed',
      error: { type: 'executionLimitExceeded' },
    });
    for (const chunk of r.chunks) expect(chunk).toStrictEqual(r.oneShot);
  }
});
