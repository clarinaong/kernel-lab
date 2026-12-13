import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import type {
  CpuRunResult,
  CpuWorkload,
  MemoryRunResult,
  MemoryWorkload,
} from '../../src/types/generated/inputs';

export function engineReference(
  page: Page,
  baseURL: string,
  module: 'cpu',
  input: CpuWorkload,
): Promise<CpuRunResult>;
export function engineReference(
  page: Page,
  baseURL: string,
  module: 'memory',
  input: MemoryWorkload,
): Promise<MemoryRunResult>;
export function engineReference(
  page: Page,
  baseURL: string,
  module: 'cpu' | 'memory',
  input: CpuWorkload | MemoryWorkload,
) {
  const manifest = JSON.parse(
    readFileSync(
      new URL('../../dist/.vite/manifest.json', import.meta.url),
      'utf8',
    ),
  );
  return page.evaluate(
    async ({ url, module, input }) => {
      const {
        ValidationWorkerClient,
      }: typeof import('../../src/validation/client') = await import(url);
      const client = new ValidationWorkerClient();
      try {
        return module === 'cpu'
          ? await client.executeCpu(input as never, { outputMode: 'trace' })
          : await client.executeMemory(input as never, { outputMode: 'trace' });
      } finally {
        client.dispose();
      }
    },
    {
      url: new URL(manifest['src/validation/client.ts'].file, baseURL).href,
      module,
      input,
    },
  );
}
