export type Options = {
  profile: 'default' | 'smoke' | 'stress';
  warmups: number;
  repetitions: number;
  timeoutMs: number;
  baselineMs: number;
  traceCpuSize: number;
  filter?: string;
};
export type Workload = {
  id: string;
  module: 'cpu' | 'memory';
  pattern: string;
  size: number;
};
export type Case = {
  id: string;
  workloadId: string;
  module: 'cpu' | 'memory';
  mode: 'trace' | 'summary';
  algorithm: {
    type: string;
    timeQuantum?: number;
    timeQuantums?: number[];
    priorityBoostInterval?: number;
  };
  overhead?: number;
  frames?: number;
};
export function options(args: string[]): Options {
  const result: Options = {
    profile: 'default',
    warmups: 3,
    repetitions: 10,
    timeoutMs: 30000,
    baselineMs: 1000,
    traceCpuSize: 20,
  };
  let profile = false;
  for (const arg of args) {
    if (arg === '--smoke' || arg === '--stress') {
      if (profile) throw new Error('Choose only one benchmark profile.');
      profile = true;
      result.profile = arg === '--smoke' ? 'smoke' : 'stress';
    } else if (arg.startsWith('--case=')) result.filter = arg.slice(7);
    else {
      const match =
        /^--(warmups|repetitions|timeout-ms|baseline-ms|trace-cpu-size)=([0-9]+)$/.exec(
          arg,
        );
      if (!match) throw new Error(`Unknown benchmark argument: ${arg}`);
      const key = {
        warmups: 'warmups',
        repetitions: 'repetitions',
        'timeout-ms': 'timeoutMs',
        'baseline-ms': 'baselineMs',
        'trace-cpu-size': 'traceCpuSize',
      }[match[1]] as
        'warmups' | 'repetitions' | 'timeoutMs' | 'baselineMs' | 'traceCpuSize';
      const value = Number(match[2]);
      if (
        !Number.isSafeInteger(value) ||
        value >
          (key === 'timeoutMs'
            ? 300000
            : key === 'baselineMs'
              ? 60000
              : key === 'traceCpuSize'
                ? 10000
                : 100) ||
        value < (key === 'warmups' ? 0 : 1)
      )
        throw new Error(`Invalid ${match[1]}.`);
      result[key] = value;
    }
  }
  if (result.profile === 'smoke') {
    if (!args.some((v) => v.startsWith('--trace-cpu-size=')))
      result.traceCpuSize = 12;
    if (!args.some((v) => v.startsWith('--warmups='))) result.warmups = 0;
    if (!args.some((v) => v.startsWith('--repetitions=')))
      result.repetitions = 1;
  }
  return result;
}
export function matrix(
  profile: Options['profile'],
  traceCpuSize = profile === 'smoke' ? 12 : 20,
) {
  const workloads: Workload[] = [],
    cases: Case[] = [];
  const cpuAlgorithms = [
    { type: 'fcfs' },
    { type: 'sjf' },
    { type: 'srtf' },
    { type: 'roundRobin', timeQuantum: 4 },
    { type: 'mlfq', timeQuantums: [2, 4, 8], priorityBoostInterval: 100 },
  ];
  function add(
    module: 'cpu' | 'memory',
    pattern: string,
    size: number,
    paired: boolean,
  ) {
    const id = `${module}/${pattern}/${size}${paired ? '/paired' : ''}`;
    workloads.push({ id, module, pattern, size });
    const algorithms =
      module === 'cpu'
        ? paired
          ? cpuAlgorithms.filter((a) => ['fcfs', 'roundRobin'].includes(a.type))
          : cpuAlgorithms
        : ['fifo', 'lru', 'optimal', 'clock'].map((type) => ({ type }));
    for (const algorithm of algorithms)
      for (const mode of paired
        ? (['trace', 'summary'] as const)
        : (['summary'] as const))
        cases.push({
          id: `${id}/${algorithm.type}/${mode}`,
          workloadId: id,
          module,
          mode,
          algorithm,
          ...(module === 'cpu'
            ? { overhead: 1 }
            : { frames: paired ? 16 : 64 }),
        });
  }
  for (const pattern of ['mixedBurstLengths', 'burstyArrivals'])
    add(
      'cpu',
      pattern,
      profile === 'smoke' ? 12 : profile === 'stress' ? 10000 : 1000,
      false,
    );
  for (const pattern of ['uniform', 'localityHeavy'])
    add(
      'memory',
      pattern,
      profile === 'smoke' ? 32 : profile === 'stress' ? 100000 : 10000,
      false,
    );
  if (profile !== 'stress') {
    add('cpu', 'mixedBurstLengths', traceCpuSize, true);
    add('memory', 'uniform', profile === 'smoke' ? 32 : 1000, true);
  }
  return { workloads, cases };
}
export function statistics(samples: number[]) {
  if (!samples.length)
    return { count: 0, median: null, p95: null, min: null, max: null };
  if (samples.some((v) => !Number.isFinite(v) || v < 0))
    throw new Error('Expected finite nonnegative measurements.');
  const sorted = [...samples].sort((a, b) => a - b),
    n = sorted.length;
  return {
    count: n,
    median:
      n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2,
    p95: sorted[Math.ceil(n * 0.95) - 1],
    min: sorted[0],
    max: sorted[n - 1],
  };
}

// Read current caps instead of maintaining a second set of benchmark budgets.
export function recordedLimits(wasm: string, worker: string, client: string) {
  function constant(source: string, name: string) {
    const match = new RegExp(
      `\\bconst\\s+${name}(?:\\s*:[^=\\n]+)?\\s*=\\s*([\\d_]+)\\s*;`,
    ).exec(source);
    if (!match) throw new Error(`Cannot read current limit ${name}.`);
    return Number(match[1].replaceAll('_', ''));
  }
  function field(name: string, key: string) {
    const block = new RegExp(
      `\\bconst\\s+${name}[^=]*=\\s*[^\\{]+\\{([^}]+)\\}`,
    ).exec(wasm)?.[1];
    const match =
      block && new RegExp(`\\b${key}\\s*:\\s*([\\d_]+)`).exec(block);
    if (!match) throw new Error(`Cannot read current limit ${name}.${key}.`);
    return Number(match[1].replaceAll('_', ''));
  }
  return {
    cpuProcesses: constant(wasm, 'MAX_SESSION_PROCESSES'),
    mlfqLevels: constant(wasm, 'MAX_MLFQ_LEVELS'),
    memoryReferences: field('MEMORY_BROWSER_LIMITS', 'processing_steps'),
    cpuSchedulingSteps: field('BROWSER_LIMITS', 'scheduling_steps'),
    cpuTraceRecords: field('BROWSER_LIMITS', 'trace_records'),
    memoryProcessingSteps: field('MEMORY_BROWSER_LIMITS', 'processing_steps'),
    memoryTraceRecords: field('MEMORY_BROWSER_LIMITS', 'trace_records'),
    cooperativeWorkUnits: constant(wasm, 'SESSION_WORK_LIMIT'),
    chunkWork: constant(worker, 'CHUNK_WORK'),
    maxQueuedExecutions: constant(worker, 'MAX_QUEUED_EXECUTIONS'),
    progressMinimumIntervalMs: constant(worker, 'PROGRESS_INTERVAL_MS'),
    maxPendingRequests: constant(client, 'MAX_PENDING_REQUESTS'),
    cancellationDeadlineMs: constant(client, 'CANCELLATION_TIMEOUT_MS'),
  };
}
