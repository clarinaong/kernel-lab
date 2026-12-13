import type {
  CpuPreset,
  GeneratedCpuWorkload,
  GeneratedCpuPreset,
  GeneratedMemoryWorkload,
  GeneratedMemoryPattern,
  GeneratedMemoryLocality,
  CpuGenerationValidationCode,
  MemoryGenerationValidationCode,
} from '../types/generated/inputs';
import type {
  GenerationKind,
  GenerationOperations,
} from '../validation/protocol';
import { parseDraft as parseMemory } from '../memory/draft';

export const presets: { value: CpuPreset; label: string }[] = [
  { value: 'cpuBoundBatch', label: 'CPU-bound batch' },
  { value: 'mixedBurstLengths', label: 'Mixed burst lengths' },
  { value: 'shortJobHeavy', label: 'Short-job heavy' },
  { value: 'longJobHeavy', label: 'Long-job heavy' },
  { value: 'burstyArrivals', label: 'Bursty arrivals' },
];
export type CpuGeneratorDraft = {
  kind: 'uniform' | CpuPreset;
  seed: string;
  processCount: string;
  maxArrivalTime: string;
  minCpuBurst: string;
  maxCpuBurst: string;
};
export type MemoryGeneratorDraft = {
  kind: 'uniform' | 'sequential' | 'repeated' | 'localityHeavy';
  seed: string;
  referenceCount: string;
  pageCount: string;
  startingPage: string;
  pattern: string;
  workingSetSize: string;
  phaseLength: string;
  hotAccessPercentage: string;
};
export const initialCpuGenerator = (): CpuGeneratorDraft => ({
  kind: 'mixedBurstLengths',
  seed: '42',
  processCount: '100',
  maxArrivalTime: '100',
  minCpuBurst: '1',
  maxCpuBurst: '100',
});
export const initialMemoryGenerator = (): MemoryGeneratorDraft => ({
  kind: 'uniform',
  seed: '42',
  referenceCount: '1000',
  pageCount: '64',
  startingPage: '0',
  pattern: '1, 2, 3',
  workingSetSize: '8',
  phaseLength: '100',
  hotAccessPercentage: '80',
});
export type Materialized =
  | { module: 'cpu'; workload: GeneratedCpuWorkload | GeneratedCpuPreset }
  | {
      module: 'memory';
      workload:
        | GeneratedMemoryWorkload
        | GeneratedMemoryPattern
        | GeneratedMemoryLocality;
    };
export type GenerationJob = {
  [K in GenerationKind]: { kind: K; input: GenerationOperations[K]['input'] };
}[GenerationKind];
export type GenerationClient = Pick<
  import('../validation/client').ValidationWorkerClient,
  GenerationKind
>;
export type Fields = Record<string, string>;
function numbers(
  draft: object,
  keys: string[],
  fields: Fields,
): Record<string, number> {
  const values: Record<string, number> = {};
  for (const key of keys) {
    const text = (draft as Record<string, string>)[key];
    if (!/^[0-9]+$/.test(text) || !Number.isSafeInteger(Number(text)))
      fields[`/${key}`] =
        'Enter a whole number from 0 to 9,007,199,254,740,991.';
    else values[key] = Number(text);
  }
  return values;
}
export function parseCpuGenerator(draft: CpuGeneratorDraft): {
  job?: GenerationJob;
  fields: Fields;
} {
  const fields: Fields = {};
  const keys = [
    'seed',
    'processCount',
    ...(draft.kind === 'uniform'
      ? ['maxArrivalTime', 'minCpuBurst', 'maxCpuBurst']
      : []),
  ];
  const values = numbers(draft, keys, fields);
  if (Object.keys(fields).length) return { fields };
  const { seed, processCount, maxArrivalTime, minCpuBurst, maxCpuBurst } =
    values;
  return {
    fields,
    job:
      draft.kind === 'uniform'
        ? {
            kind: 'generateCpu',
            input: {
              seed,
              processCount,
              maxArrivalTime,
              minCpuBurst,
              maxCpuBurst,
            },
          }
        : {
            kind: 'generateCpuPreset',
            input: { preset: draft.kind, seed, processCount },
          },
  };
}
export function parseMemoryGenerator(draft: MemoryGeneratorDraft): {
  job?: GenerationJob;
  fields: Fields;
} {
  const fields: Fields = {};
  const keys = ['referenceCount'];
  if (draft.kind !== 'repeated') keys.push('pageCount');
  if (draft.kind === 'uniform' || draft.kind === 'localityHeavy')
    keys.push('seed');
  if (draft.kind === 'sequential') keys.push('startingPage');
  if (draft.kind === 'localityHeavy')
    keys.push('workingSetSize', 'phaseLength', 'hotAccessPercentage');
  const values = numbers(draft, keys, fields);
  let pattern: number[] = [];
  if (draft.kind === 'repeated') {
    const parsed = parseMemory({
      policy: 'fifo',
      frames: '1',
      references: draft.pattern,
    });
    if (!parsed.input)
      fields['/pattern'] = Object.values(parsed.errors).join(' ');
    else pattern = parsed.input.references;
  }
  if (Object.keys(fields).length) return { fields };
  const {
    seed,
    referenceCount,
    pageCount,
    startingPage,
    workingSetSize,
    phaseLength,
    hotAccessPercentage,
  } = values;
  const job: GenerationJob =
    draft.kind === 'uniform'
      ? { kind: 'generateMemory', input: { seed, referenceCount, pageCount } }
      : draft.kind === 'localityHeavy'
        ? {
            kind: 'generateMemoryLocality',
            input: {
              seed,
              referenceCount,
              pageCount,
              workingSetSize,
              phaseLength,
              hotAccessPercentage,
            },
          }
        : {
            kind: 'generateMemoryPattern',
            input:
              draft.kind === 'sequential'
                ? {
                    type: 'sequential',
                    referenceCount,
                    pageCount,
                    startingPage,
                  }
                : { type: 'repeated', referenceCount, pattern },
          };
  return { fields, job };
}
const messages: Record<
  CpuGenerationValidationCode | MemoryGenerationValidationCode,
  string
> = {
  MustBePositive: 'Enter a whole number greater than zero.',
  ExceedsMaxSafeInteger: 'Use a value at most 9,007,199,254,740,991.',
  ExceedsProcessLimit: 'Use at most 10,000 generated processes.',
  InvalidBurstRange: 'Maximum burst must be at least the minimum burst.',
  ExceedsReferenceLimit: 'Use at most 100,000 generated references.',
  InvalidStartingPage: 'Starting page must be less than page count.',
  EmptyPattern: 'Enter at least one page in the repeated pattern.',
  ExceedsPatternLimit: 'Use at most 100,000 pages in the repeated pattern.',
  InvalidWorkingSetSize: 'Working-set size must not exceed page count.',
  InvalidPercentage: 'Use a percentage from 0 to 100.',
};
export function generationFields(
  errors: {
    field: string;
    code: CpuGenerationValidationCode | MemoryGenerationValidationCode;
  }[],
): Fields {
  const fields: Fields = {};
  for (const error of errors) {
    const field = error.field.startsWith('/pattern/')
      ? '/pattern'
      : error.field;
    fields[field] = [fields[field], messages[error.code]]
      .filter(Boolean)
      .join(' ');
  }
  return fields;
}
export async function executeGeneration(
  client: GenerationClient,
  job: GenerationJob,
) {
  // Keep the request/result pairs discriminated at the worker boundary.
  switch (job.kind) {
    case 'generateCpu':
      return client.generateCpu(job.input);
    case 'generateCpuPreset':
      return client.generateCpuPreset(job.input);
    case 'generateMemory':
      return client.generateMemory(job.input);
    case 'generateMemoryPattern':
      return client.generateMemoryPattern(job.input);
    case 'generateMemoryLocality':
      return client.generateMemoryLocality(job.input);
  }
}
