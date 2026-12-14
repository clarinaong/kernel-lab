import type { Case, Options, Workload } from './config.ts';
import type { ValidationWorkerClient } from '../src/validation/client.ts';
import type {
  ExecutionProgress,
  CpuWorkload,
  MemoryWorkload,
  GeneratedCpuPreset,
  GeneratedMemoryWorkload,
  GeneratedMemoryLocality,
} from '../src/types/generated/inputs.ts';

export type Sample = {
  status: 'success' | 'limit-rejection' | 'timeout' | 'failure';
  requestMs: number;
  delaysMs: number[];
  progress: (ExecutionProgress & { atMs: number })[];
  error?: unknown;
  simulatedMetrics?: unknown;
  signature?: string;
  trace?: { events: number; intervals?: number; inspectionChanges?: number };
  workerRestarted: boolean;
};
export type CaseResult = {
  definition: Case;
  idleDelaysMs: number[];
  warmups: Sample[];
  samples: Sample[];
  deterministic: boolean | null;
};
type State = {
  run: (definition: Case) => Promise<CaseResult>;
  cancel: () => Promise<unknown[]>;
  dispose: () => void;
};
declare global {
  interface Window {
    kernelLabBenchmark?: State;
  }
}

// Passed directly to Playwright evaluate: all runtime helpers live in this closure.
export async function initialize(args: {
  url: string;
  options: Options;
  workloads: Workload[];
}) {
  const { ValidationWorkerClient } = (await import(
    args.url
  )) as typeof import('../src/validation/client.ts');
  const { options } = args;
  const source = new Map<
    string,
    GeneratedCpuPreset | GeneratedMemoryWorkload | GeneratedMemoryLocality
  >();
  let client: ValidationWorkerClient | undefined;
  const emptyCpu: CpuWorkload = {
    processes: [],
    algorithm: { type: 'fcfs' },
    contextSwitchOverhead: 0,
  };
  const pause = (ms: number) =>
    new Promise<void>((resolve) => setTimeout(resolve, ms));
  async function digest(value: unknown) {
    const buffer = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(JSON.stringify(value)),
    );
    return Array.from(new Uint8Array(buffer), (n) =>
      n.toString(16).padStart(2, '0'),
    ).join('');
  }
  function monitor() {
    const delays: number[] = [];
    let previous = performance.now();
    const timer = setInterval(() => {
      const now = performance.now();
      delays.push(Math.max(0, now - previous - 10));
      previous = now;
    }, 10);
    return async () => {
      await pause(0);
      clearInterval(timer);
      return delays;
    };
  }
  async function idle(ms: number) {
    const stop = monitor();
    await pause(ms);
    return stop();
  }
  async function validateWorker(owned: ValidationWorkerClient) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        owned.validateCpuInput(emptyCpu),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => {
            owned.dispose();
            reject(new Error('Worker initialization timed out.'));
          }, options.timeoutMs);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
  async function freshWorker() {
    const start = performance.now();
    const owned = new ValidationWorkerClient();
    try {
      const result = await validateWorker(owned);
      if (result.status !== 'valid')
        throw new Error('Initialization validation failed.');
      return performance.now() - start;
    } finally {
      owned.dispose();
    }
  }
  const firstFreshWorkerMs = await freshWorker();
  const coldWarmupsMs = [],
    coldSamplesMs = [];
  for (let i = 0; i < options.warmups; i++)
    coldWarmupsMs.push(await freshWorker());
  for (let i = 0; i < options.repetitions; i++)
    coldSamplesMs.push(await freshWorker());
  async function ensure() {
    const restarted = !client || client.isDisposed();
    if (restarted) {
      client = new ValidationWorkerClient();
      await validateWorker(client);
    }
    return { owned: client!, restarted };
  }
  const workloadMetadata = [];
  for (const workload of args.workloads) {
    const { owned } = await ensure();
    const generated =
      workload.module === 'cpu'
        ? await owned.generateCpuPreset({
            preset: workload.pattern as 'mixedBurstLengths' | 'burstyArrivals',
            seed: 42,
            processCount: workload.size,
          })
        : workload.pattern === 'uniform'
          ? await owned.generateMemory({
              seed: 42,
              referenceCount: workload.size,
              pageCount: 256,
            })
          : await owned.generateMemoryLocality({
              seed: 42,
              referenceCount: workload.size,
              pageCount: 256,
              workingSetSize: 16,
              phaseLength: 500,
              hotAccessPercentage: 90,
            });
    if (generated.status !== 'completed')
      throw new Error(`Generation failed: ${JSON.stringify(generated)}`);
    source.set(workload.id, generated.result);
    const { processes, references, ...metadata } =
      generated.result as GeneratedCpuPreset & GeneratedMemoryWorkload;
    workloadMetadata.push({
      ...workload,
      ...metadata,
      materializedSha256: await digest(processes ?? references),
    });
  }
  async function sample(definition: Case, iteration: string): Promise<Sample> {
    const { owned, restarted } = await ensure();
    const workload = source.get(definition.workloadId)!;
    const input =
      'processes' in workload
        ? {
            processes: workload.processes,
            algorithm: definition.algorithm,
            contextSwitchOverhead: definition.overhead!,
          }
        : {
            references: workload.references,
            algorithm: definition.algorithm,
            frameCount: definition.frames!,
          };
    const updates: Sample['progress'] = [],
      stop = monitor();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const start = performance.now();
    const control = {
      comparisonId: `${definition.id}/${iteration}`,
      jobId: iteration,
      onProgress: (progress: ExecutionProgress) =>
        updates.push({ ...progress, atMs: performance.now() - start }),
    };
    const request = (
      'processes' in input
        ? owned.executeCpu(
            input as CpuWorkload,
            { outputMode: definition.mode },
            control,
          )
        : owned.executeMemory(
            input as MemoryWorkload,
            { outputMode: definition.mode },
            control,
          )
    ).catch((error: unknown) => ({
      status: 'transportFailure' as const,
      error: String(error),
    }));
    const result = await Promise.race([
      request,
      new Promise<{ status: 'timeout' }>((resolve) => {
        timeout = setTimeout(
          () => resolve({ status: 'timeout' }),
          options.timeoutMs,
        );
      }),
    ]);
    const requestMs = performance.now() - start;
    clearTimeout(timeout);
    if (result.status === 'timeout') owned.dispose();
    const delaysMs = await stop();
    const common = {
      requestMs,
      delaysMs,
      progress: updates,
      workerRestarted: restarted,
    };
    if (result.status === 'timeout') return { ...common, status: 'timeout' };
    if (result.status !== 'completed')
      return {
        ...common,
        status:
          result.status === 'failed' &&
          result.error.type === 'executionLimitExceeded'
            ? 'limit-rejection'
            : 'failure',
        error: result.error,
      };
    const r = result.result;
    const summary =
      'aggregates' in r ? { ...r, trace: null } : { ...r, events: null };
    const trace =
      'aggregates' in r
        ? {
            events: r.trace?.events.length ?? 0,
            intervals: r.trace?.intervals.length ?? 0,
            inspectionChanges: r.trace?.inspection?.changes.length ?? 0,
          }
        : { events: r.events?.length ?? 0 };
    const retainedTrace =
      'aggregates' in r ? r.trace !== null : r.events !== null;
    if (
      (definition.mode === 'summary' && retainedTrace) ||
      (definition.mode === 'trace' && !retainedTrace)
    )
      return {
        ...common,
        status: 'failure',
        error: 'Output mode did not match retained trace shape.',
      };
    return {
      ...common,
      status: 'success',
      simulatedMetrics: 'aggregates' in r ? r.aggregates : r.metrics,
      signature: await digest(summary),
      trace,
    };
  }
  window.kernelLabBenchmark = {
    async run(definition) {
      const idleDelaysMs = await idle(Math.max(100, options.baselineMs / 10));
      const warmups: Sample[] = [],
        samples: Sample[] = [];
      for (let i = 0; i < options.warmups; i++) {
        console.info(
          `KERNELBENCH ${definition.id} warmup ${i + 1}/${options.warmups}`,
        );
        warmups.push(await sample(definition, `warmup-${i}`));
      }
      for (let i = 0; i < options.repetitions; i++) {
        console.info(
          `KERNELBENCH ${definition.id} measured ${i + 1}/${options.repetitions}`,
        );
        samples.push(await sample(definition, `measured-${i}`));
      }
      const signatures = [...warmups, ...samples]
        .filter((s) => s.status === 'success')
        .map((s) => s.signature);
      return {
        definition,
        idleDelaysMs,
        warmups,
        samples,
        deterministic:
          signatures.length < 2 ? null : new Set(signatures).size === 1,
      };
    },
    async cancel() {
      const probes = [];
      for (const kind of [
        'cpu-execution',
        'memory-processing',
        'memory-preprocessing',
      ]) {
        const { owned: generatorClient } = await ensure();
        const cpu = kind === 'cpu-execution';
        const generated = cpu
          ? await generatorClient.generateCpuPreset({
              preset: 'mixedBurstLengths',
              seed: 42,
              processCount: 1000,
            })
          : await generatorClient.generateMemory({
              seed: 42,
              referenceCount: 10000,
              pageCount: 256,
            });
        if (generated.status !== 'completed')
          throw new Error('Cancellation probe generation failed.');
        const input =
          'processes' in generated.result
            ? {
                algorithm: { type: 'roundRobin' as const, timeQuantum: 4 },
                processes: generated.result.processes,
                contextSwitchOverhead: 1,
              }
            : {
                algorithm: {
                  type:
                    kind === 'memory-preprocessing'
                      ? ('optimal' as const)
                      : ('fifo' as const),
                },
                references: generated.result.references,
                frameCount: 64,
              };
        for (
          let iteration = 0;
          iteration < options.warmups + options.repetitions;
          iteration++
        ) {
          const { owned } = await ensure();
          const comparisonId = `${kind}-${iteration}`;
          let ready!: (progress: ExecutionProgress) => void;
          const phase = new Promise<ExecutionProgress>((resolve) => {
            ready = resolve;
          });
          let oldAfterAck = 0,
            acknowledged = false;
          const start = performance.now();
          const progress: (ExecutionProgress & { atMs: number })[] = [];
          const wantedPhase: ExecutionProgress['phase'] =
            kind === 'memory-preprocessing' ? 'preprocessing' : 'execution';
          const control = {
            comparisonId,
            jobId: kind,
            onProgress: (p: ExecutionProgress) => {
              if (acknowledged) oldAfterAck++;
              progress.push({ ...p, atMs: performance.now() - start });
              if (
                p.phase === wantedPhase &&
                (kind !== 'memory-preprocessing' || p.preprocessed > 0)
              )
                ready(p);
            },
          };
          const active = (
            'processes' in input
              ? owned.executeCpu(
                  input as CpuWorkload,
                  { outputMode: 'summary' },
                  control,
                )
              : owned.executeMemory(input, { outputMode: 'summary' }, control)
          ).then(
            (result) => ({ result }),
            (error: unknown) => ({ error: String(error) }),
          );
          let phaseTimer: ReturnType<typeof setTimeout> | undefined;
          const observed = await Promise.race([
            phase.then((p) => ({ progress: p })),
            active,
            new Promise<{ timeout: true }>((resolve) => {
              phaseTimer = setTimeout(
                () => resolve({ timeout: true }),
                options.timeoutMs,
              );
            }),
          ]);
          clearTimeout(phaseTimer);
          const cancelStart = performance.now();
          await owned.cancelExecutions(comparisonId);
          const cancellationMs = performance.now() - cancelStart;
          acknowledged = true;
          const activeOutcome = await active;
          const disposed = owned.isDisposed();
          const next = (await ensure()).owned;
          const freshGenerated = cpu
            ? await next.generateCpuPreset({
                preset: 'mixedBurstLengths',
                seed: 42,
                processCount: 3,
              })
            : await next.generateMemory({
                seed: 42,
                referenceCount: 20,
                pageCount: 256,
              });
          if (freshGenerated.status !== 'completed')
            throw new Error('Fresh probe generation failed.');
          const freshProgress: ExecutionProgress[] = [];
          const fresh =
            'processes' in freshGenerated.result
              ? await next.executeCpu(
                  {
                    processes: freshGenerated.result.processes,
                    algorithm: { type: 'fcfs' },
                    contextSwitchOverhead: 1,
                  },
                  { outputMode: 'summary' },
                  {
                    comparisonId: `${comparisonId}-fresh`,
                    jobId: 'fresh',
                    onProgress: (p: ExecutionProgress) => {
                      freshProgress.push(p);
                    },
                  },
                )
              : await next.executeMemory(
                  {
                    references: freshGenerated.result.references,
                    algorithm: { type: 'fifo' },
                    frameCount: 3,
                  },
                  { outputMode: 'summary' },
                  {
                    comparisonId: `${comparisonId}-fresh`,
                    jobId: 'fresh',
                    onProgress: (p: ExecutionProgress) => {
                      freshProgress.push(p);
                    },
                  },
                );
          const correctFresh =
            fresh.status === 'completed' &&
            ('aggregates' in fresh.result
              ? fresh.result.aggregates.completedProcesses === 3
              : fresh.result.metrics.processedReferences === 20);
          probes.push({
            kind,
            warmup: iteration < options.warmups,
            iteration,
            observed,
            progress,
            cancellationMs,
            acknowledgement: disposed
              ? 'worker-disposed; acknowledgement not observed'
              : 'worker-acknowledged',
            activeOutcome,
            oldProgressAfterAcknowledgement: oldAfterAck,
            fresh,
            freshProgress,
            passed:
              'progress' in observed &&
              'error' in activeOutcome &&
              activeOutcome.error.includes('cancelled') &&
              correctFresh &&
              oldAfterAck === 0,
          });
        }
      }
      return probes;
    },
    dispose() {
      client?.dispose();
    },
  };
  return {
    firstFreshWorkerMs,
    coldWarmupsMs,
    coldSamplesMs,
    workloadMetadata,
    idleDelaysMs: await idle(options.baselineMs),
    browser: {
      userAgent: navigator.userAgent,
      visibilityState: document.visibilityState,
      hardwareConcurrency: navigator.hardwareConcurrency,
      deviceMemoryGiB:
        (navigator as Navigator & { deviceMemory?: number }).deviceMemory ??
        null,
    },
    memory: {
      status: 'unavailable',
      crossOriginIsolated,
      userAgentSpecificMemoryApi:
        'measureUserAgentSpecificMemory' in performance,
      note: 'No worker/WASM/process allocation measurement is available in this non-isolated preview. No byte usage is inferred from workload size; no hosting headers are changed.',
    },
  };
}
export function measureCase(definition: Case) {
  if (!window.kernelLabBenchmark) throw new Error('Benchmark not initialized.');
  return window.kernelLabBenchmark.run(definition);
}
export function cancellationProbes() {
  if (!window.kernelLabBenchmark) throw new Error('Benchmark not initialized.');
  return window.kernelLabBenchmark.cancel();
}
export function dispose() {
  window.kernelLabBenchmark?.dispose();
  delete window.kernelLabBenchmark;
}
