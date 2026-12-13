import init, {
  generateCpu,
  generateCpuPreset,
  generateMemory,
  generateMemoryPattern,
  generateMemoryLocality,
  CpuExecutionSession,
  MemoryExecutionSession,
  validateCpuInput,
  validateMemoryInput,
} from '../generated/wasm/kernellab_wasm';
import type {
  CpuRunResult,
  MemoryRunResult,
  ExecutionProgress,
} from '../types/generated/inputs';
import type { ValidationRequest, ValidationResponse } from './protocol';

let initialization: ReturnType<typeof init> | undefined;

function reply(response: ValidationResponse) {
  self.postMessage(response);
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function validate(
  request: Exclude<
    ValidationRequest,
    { kind: 'executeCpu' | 'executeMemory' | 'cancel' }
  >,
) {
  try {
    initialization ??= Promise.resolve().then(() => init());
    await initialization;
  } catch (error) {
    reply({
      id: request.id,
      status: 'failure',
      phase: 'initialization',
      message: message(error),
    });
    return;
  }

  try {
    if (request.kind === 'generateCpu') {
      reply({
        id: request.id,
        kind: request.kind,
        status: 'success',
        result: generateCpu(request.input),
      });
    } else if (request.kind === 'generateCpuPreset') {
      reply({
        id: request.id,
        kind: request.kind,
        status: 'success',
        result: generateCpuPreset(request.input),
      });
    } else if (request.kind === 'generateMemory') {
      reply({
        id: request.id,
        kind: request.kind,
        status: 'success',
        result: generateMemory(request.input),
      });
    } else if (request.kind === 'generateMemoryPattern') {
      reply({
        id: request.id,
        kind: request.kind,
        status: 'success',
        result: generateMemoryPattern(request.input),
      });
    } else if (request.kind === 'generateMemoryLocality') {
      reply({
        id: request.id,
        kind: request.kind,
        status: 'success',
        result: generateMemoryLocality(request.input),
      });
    } else if (request.kind === 'cpu') {
      reply({
        id: request.id,
        kind: 'cpu',
        status: 'success',
        result: validateCpuInput(request.input),
      });
    } else {
      reply({
        id: request.id,
        kind: 'memory',
        status: 'success',
        result: validateMemoryInput(request.input),
      });
    }
  } catch (error) {
    reply({
      id: request.id,
      status: 'failure',
      phase: 'execution',
      message: message(error),
    });
  }
}

type ExecutionRequest = Extract<
  ValidationRequest,
  { kind: 'executeCpu' | 'executeMemory' }
>;
type Job = {
  request: ExecutionRequest;
  cancelled: boolean;
  session?: CpuExecutionSession | MemoryExecutionSession;
};
// One active execution plus at most three waiting executions. No worker pool.
const MAX_QUEUED_EXECUTIONS = 3;
const CHUNK_WORK = 256;
const PROGRESS_INTERVAL_MS = 50;
const queue: Job[] = [];
let active: Job | undefined;
function release(job: Job) {
  job.session?.dispose();
  job.session?.free();
  job.session = undefined;
  job.request.input = undefined;
}
function progress(job: Job, value: ExecutionProgress) {
  if (job.request.context && !job.cancelled)
    reply({
      id: job.request.id,
      status: 'progress',
      context: job.request.context,
      progress: value,
    });
}
async function pump() {
  if (active) return;
  const job = queue.shift();
  if (!job) return;
  active = job;
  const request = job.request;
  let phase: ExecutionProgress['phase'] | undefined;
  let sent = -Infinity;
  try {
    initialization ??= Promise.resolve().then(() => init());
    try {
      await initialization;
    } catch (error) {
      if (!job.cancelled)
        reply({
          id: request.id,
          status: 'failure',
          phase: 'initialization',
          message: message(error),
        });
      return;
    }
    if (job.cancelled) return;
    job.session =
      request.kind === 'executeCpu'
        ? new CpuExecutionSession(request.input, request.options)
        : new MemoryExecutionSession(request.input, request.options);
    while (!job.cancelled && job.session) {
      const update = job.session.advance(CHUNK_WORK);
      const now = performance.now();
      if (
        update.result ||
        phase !== update.progress.phase ||
        now - sent >= PROGRESS_INTERVAL_MS
      ) {
        progress(job, update.progress);
        sent = now;
        phase = update.progress.phase;
      }
      if (update.result) {
        if (request.kind === 'executeCpu')
          reply({
            id: request.id,
            kind: request.kind,
            status: 'success',
            result: update.result as CpuRunResult,
          });
        else
          reply({
            id: request.id,
            kind: request.kind,
            status: 'success',
            result: update.result as MemoryRunResult,
          });
        break;
      }
      // A task, not a microtask: allow cancellation/other messages between chunks.
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  } catch (error) {
    if (!job.cancelled)
      reply({
        id: request.id,
        status: 'failure',
        phase: 'execution',
        message: message(error),
      });
  } finally {
    release(job);
    if (active === job) {
      active = undefined;
      void pump();
    }
  }
}
self.addEventListener('message', (event: MessageEvent<ValidationRequest>) => {
  const request = event.data;
  if (request.kind === 'cancel') {
    const matches = (job: Job) =>
      !request.comparisonId ||
      job.request.context?.comparisonId === request.comparisonId;
    for (let index = queue.length - 1; index >= 0; index--) {
      const job = queue[index];
      if (matches(job)) {
        queue.splice(index, 1);
        job.cancelled = true;
        release(job);
        reply({ id: job.request.id, status: 'cancelled' });
      }
    }
    const initializing = active && matches(active) && !active.session;
    if (active && matches(active)) {
      active.cancelled = true;
      release(active);
      reply({ id: active.request.id, status: 'cancelled' });
    }
    // Initialization is an opaque async operation. Let the client timeout
    // terminate this worker if it cannot be acknowledged as disposed.
    if (!initializing)
      reply({ id: request.id, kind: 'cancel', status: 'acknowledged' });
  } else if (
    request.kind === 'executeCpu' ||
    request.kind === 'executeMemory'
  ) {
    if (queue.length >= MAX_QUEUED_EXECUTIONS)
      reply({
        id: request.id,
        status: 'failure',
        phase: 'execution',
        message: 'Worker execution queue limit exceeded.',
      });
    else {
      queue.push({ request, cancelled: false });
      void pump();
    }
  } else {
    void validate(request);
  }
});
