import type {
  CpuExecutionOptions,
  CpuRunResult,
  CpuWorkload,
  MemoryWorkload,
  MemoryExecutionOptions,
  MemoryRunResult,
} from '../types/generated/inputs';
import type {
  GenerationKind,
  GenerationOperations,
  CpuValidationResult,
  MemoryValidationResult,
  ValidationRequest,
  ValidationResponse,
} from './protocol';

type Pending = (
  | {
      [K in GenerationKind]: {
        kind: K;
        resolve: (result: GenerationOperations[K]['result']) => void;
      };
    }[GenerationKind]
  | { kind: 'executeMemory'; resolve: (result: MemoryRunResult) => void }
  | { kind: 'executeCpu'; resolve: (result: CpuRunResult) => void }
  | { kind: 'cpu'; resolve: (result: CpuValidationResult) => void }
  | { kind: 'memory'; resolve: (result: MemoryValidationResult) => void }
) & { reject: (error: Error) => void };

/** Own one worker explicitly; call dispose when its owner no longer needs it. */
export class ValidationWorkerClient {
  private readonly worker: Worker;
  private readonly pending = new Map<string, Pending>();
  private stopped: Error | undefined;

  constructor() {
    this.worker = new Worker(
      new URL('./validation.worker.ts', import.meta.url),
      {
        type: 'module',
      },
    );
    this.worker.addEventListener('message', this.onMessage);
    this.worker.addEventListener('error', this.onError);
    this.worker.addEventListener('messageerror', this.onMessageError);
  }

  validateCpuInput(input: unknown): Promise<CpuValidationResult> {
    return new Promise((resolve, reject) => {
      this.send({ kind: 'cpu', resolve, reject }, input);
    });
  }

  validateMemoryInput(input: unknown): Promise<MemoryValidationResult> {
    return new Promise((resolve, reject) => {
      this.send({ kind: 'memory', resolve, reject }, input);
    });
  }

  executeCpu(
    input: CpuWorkload,
    options: CpuExecutionOptions,
  ): Promise<CpuRunResult> {
    return new Promise((resolve, reject) => {
      this.send({ kind: 'executeCpu', resolve, reject }, input, options);
    });
  }

  executeMemory(
    input: MemoryWorkload,
    options: MemoryExecutionOptions,
  ): Promise<MemoryRunResult> {
    return new Promise((resolve, reject) => {
      this.send({ kind: 'executeMemory', resolve, reject }, input, options);
    });
  }

  generateCpu(
    input: GenerationOperations['generateCpu']['input'],
  ): Promise<GenerationOperations['generateCpu']['result']> {
    return new Promise((resolve, reject) => {
      this.send({ kind: 'generateCpu', resolve, reject }, input);
    });
  }

  generateCpuPreset(
    input: GenerationOperations['generateCpuPreset']['input'],
  ): Promise<GenerationOperations['generateCpuPreset']['result']> {
    return new Promise((resolve, reject) => {
      this.send({ kind: 'generateCpuPreset', resolve, reject }, input);
    });
  }

  generateMemory(
    input: GenerationOperations['generateMemory']['input'],
  ): Promise<GenerationOperations['generateMemory']['result']> {
    return new Promise((resolve, reject) => {
      this.send({ kind: 'generateMemory', resolve, reject }, input);
    });
  }

  generateMemoryPattern(
    input: GenerationOperations['generateMemoryPattern']['input'],
  ): Promise<GenerationOperations['generateMemoryPattern']['result']> {
    return new Promise((resolve, reject) => {
      this.send({ kind: 'generateMemoryPattern', resolve, reject }, input);
    });
  }

  generateMemoryLocality(
    input: GenerationOperations['generateMemoryLocality']['input'],
  ): Promise<GenerationOperations['generateMemoryLocality']['result']> {
    return new Promise((resolve, reject) => {
      this.send({ kind: 'generateMemoryLocality', resolve, reject }, input);
    });
  }

  dispose(): void {
    this.stop(new Error('Validation worker has been disposed.'));
  }

  private send(
    pending: Pending,
    input: unknown,
    options?: CpuExecutionOptions | MemoryExecutionOptions,
  ): void {
    if (this.stopped) {
      pending.reject(this.stopped);
      return;
    }
    const id = crypto.randomUUID();
    let request: ValidationRequest;
    if (pending.kind === 'executeCpu' || pending.kind === 'executeMemory') {
      if (!options) {
        pending.reject(
          new Error(
            `${pending.kind === 'executeCpu' ? 'CPU' : 'Memory'} execution options are required.`,
          ),
        );
        return;
      }
      request = { id, kind: pending.kind, input, options };
    } else {
      request = { id, kind: pending.kind, input };
    }
    this.pending.set(id, pending);
    try {
      this.worker.postMessage(request);
    } catch (error) {
      this.pending.delete(id);
      pending.reject(error instanceof Error ? error : new Error(String(error)));
    }
  }

  private onMessage = (event: MessageEvent<ValidationResponse>): void => {
    const response = event.data;
    const pending = this.pending.get(response.id);
    if (!pending) return;
    this.pending.delete(response.id);
    if (response.status === 'failure') {
      pending.reject(
        new Error(
          `Validation worker ${response.phase} failed: ${response.message}`,
        ),
      );
    } else if (
      pending.kind === 'executeCpu' &&
      response.kind === 'executeCpu'
    ) {
      pending.resolve(response.result);
    } else if (
      pending.kind === 'executeMemory' &&
      response.kind === 'executeMemory'
    ) {
      pending.resolve(response.result);
    } else if (
      pending.kind === 'generateCpu' &&
      response.kind === 'generateCpu'
    ) {
      pending.resolve(response.result);
    } else if (
      pending.kind === 'generateCpuPreset' &&
      response.kind === 'generateCpuPreset'
    ) {
      pending.resolve(response.result);
    } else if (
      pending.kind === 'generateMemory' &&
      response.kind === 'generateMemory'
    ) {
      pending.resolve(response.result);
    } else if (
      pending.kind === 'generateMemoryPattern' &&
      response.kind === 'generateMemoryPattern'
    ) {
      pending.resolve(response.result);
    } else if (
      pending.kind === 'generateMemoryLocality' &&
      response.kind === 'generateMemoryLocality'
    ) {
      pending.resolve(response.result);
    } else if (pending.kind === 'cpu' && response.kind === 'cpu') {
      pending.resolve(response.result);
    } else if (pending.kind === 'memory' && response.kind === 'memory') {
      pending.resolve(response.result);
    } else {
      pending.reject(
        new Error('Validation worker returned the wrong response kind.'),
      );
    }
  };

  private onError = (event: ErrorEvent): void => {
    this.stop(new Error(event.message || 'Validation worker failed.'));
  };

  private onMessageError = (): void => {
    this.stop(
      new Error('Validation worker response could not be deserialized.'),
    );
  };

  private stop(error: Error): void {
    if (this.stopped) return;
    this.stopped = error;
    this.worker.removeEventListener('message', this.onMessage);
    this.worker.removeEventListener('error', this.onError);
    this.worker.removeEventListener('messageerror', this.onMessageError);
    this.worker.terminate();
    for (const pending of this.pending.values()) pending.reject(error);
    this.pending.clear();
  }
}
