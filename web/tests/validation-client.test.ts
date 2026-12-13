import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ValidationWorkerClient } from '../src/validation/client';
import type {
  CpuValidationResult,
  MemoryValidationResult,
  ValidationRequest,
  ValidationResponse,
} from '../src/validation/protocol';

class TestWorker extends EventTarget {
  static instances: TestWorker[] = [];
  readonly requests: ValidationRequest[] = [];
  readonly terminate = vi.fn();
  readonly removeEventListener = vi.fn(super.removeEventListener.bind(this));
  readonly postMessage = vi.fn((request: ValidationRequest) => {
    this.requests.push(request);
  });

  constructor(
    readonly url: URL,
    readonly options: WorkerOptions,
  ) {
    super();
    TestWorker.instances.push(this);
  }

  respond(response: ValidationResponse) {
    this.dispatchEvent(new MessageEvent('message', { data: response }));
  }
}

let client: ValidationWorkerClient;
let worker: TestWorker;

beforeEach(() => {
  TestWorker.instances = [];
  vi.stubGlobal('Worker', TestWorker);
  client = new ValidationWorkerClient();
  worker = TestWorker.instances[0];
});

afterEach(() => {
  client.dispose();
  vi.unstubAllGlobals();
});

const validCpu: CpuValidationResult = {
  status: 'valid',
  input: {
    processes: [],
    algorithm: { type: 'fcfs' },
    contextSwitchOverhead: 0,
  },
};
const validMemory: MemoryValidationResult = {
  status: 'valid',
  input: { algorithm: { type: 'fifo' }, frameCount: 1, references: [] },
};

describe('ValidationWorkerClient', () => {
  test('constructs a module worker and correlates out-of-order concurrent replies', async () => {
    expect(worker.options).toEqual({ type: 'module' });
    expect(worker.url.pathname).toContain('validation.worker.ts');
    const cpu = client.validateCpuInput({ cpu: 1 });
    const memory = client.validateMemoryInput({ memory: 1 });
    const anotherCpu = client.validateCpuInput({ cpu: 2 });
    const [first, second, third] = worker.requests;
    expect(new Set(worker.requests.map(({ id }) => id)).size).toBe(3);
    expect(worker.requests.map(({ kind, input }) => ({ kind, input }))).toEqual(
      [
        { kind: 'cpu', input: { cpu: 1 } },
        { kind: 'memory', input: { memory: 1 } },
        { kind: 'cpu', input: { cpu: 2 } },
      ],
    );
    const invalid = {
      status: 'invalid',
      errors: [{ field: '/processes/0/id', code: 'BlankIdentifier' }],
    } as const;
    worker.respond({
      id: third.id,
      kind: 'cpu',
      status: 'success',
      result: { ...invalid, errors: [...invalid.errors] },
    });
    worker.respond({
      id: second.id,
      kind: 'memory',
      status: 'success',
      result: validMemory,
    });
    worker.respond({
      id: first.id,
      kind: 'cpu',
      status: 'success',
      result: validCpu,
    });
    await expect(cpu).resolves.toEqual(validCpu);
    await expect(memory).resolves.toEqual(validMemory);
    await expect(anotherCpu).resolves.toEqual(invalid);
  });

  test('returns malformed Rust results normally and ignores unknown or duplicate replies', async () => {
    const first = client.validateCpuInput(null);
    const id = worker.requests[0].id;
    const malformed = {
      status: 'malformed',
      error: { message: 'missing field' },
    } as const;
    worker.respond({
      id: 'unknown',
      kind: 'cpu',
      status: 'success',
      result: validCpu,
    });
    worker.respond({ id, kind: 'cpu', status: 'success', result: malformed });
    worker.respond({ id, kind: 'cpu', status: 'success', result: validCpu });
    await expect(first).resolves.toEqual(malformed);
    const next = client.validateMemoryInput({});
    worker.respond({ id, kind: 'cpu', status: 'success', result: validCpu });
    worker.respond({
      id: worker.requests[1].id,
      kind: 'memory',
      status: 'success',
      result: validMemory,
    });
    await expect(next).resolves.toEqual(validMemory);
  });

  test.each(['initialization', 'execution'] as const)(
    'rejects %s failures without confusing concurrent requests',
    async (phase) => {
      const failed = client.validateCpuInput({});
      const other = client.validateMemoryInput({});
      const failure = expect(failed).rejects.toThrow(`${phase} failed: broken`);
      worker.respond({
        id: worker.requests[0].id,
        status: 'failure',
        phase,
        message: 'broken',
      });
      worker.respond({
        id: worker.requests[1].id,
        kind: 'memory',
        status: 'success',
        result: validMemory,
      });
      await failure;
      await expect(other).resolves.toEqual(validMemory);
    },
  );

  test('rejects synchronous postMessage failures and keeps other requests usable', async () => {
    const other = client.validateMemoryInput({});
    worker.postMessage.mockImplementationOnce(() => {
      throw new DOMException('Cannot clone', 'DataCloneError');
    });
    await expect(client.validateCpuInput(() => {})).rejects.toThrow(
      'Cannot clone',
    );
    worker.respond({
      id: worker.requests[0].id,
      kind: 'memory',
      status: 'success',
      result: validMemory,
    });
    await expect(other).resolves.toEqual(validMemory);
    expect(worker.terminate).not.toHaveBeenCalled();
  });

  test.each(['error', 'messageerror'])(
    'rejects all pending and future requests on %s',
    async (eventType) => {
      const cpu = client.validateCpuInput({});
      const memory = client.validateMemoryInput({});
      const outcomes = Promise.allSettled([cpu, memory]);
      worker.dispatchEvent(
        eventType === 'error'
          ? new ErrorEvent('error', { message: 'worker crashed' })
          : new MessageEvent('messageerror'),
      );
      expect(await outcomes).toEqual([
        { status: 'rejected', reason: expect.any(Error) },
        { status: 'rejected', reason: expect.any(Error) },
      ]);
      await expect(client.validateCpuInput({})).rejects.toThrow();
      await expect(client.validateMemoryInput({})).rejects.toThrow();
      expect(worker.requests).toHaveLength(2);
      expect(worker.terminate).toHaveBeenCalledTimes(1);
      expect(
        worker.removeEventListener.mock.calls.map(([type]) => type),
      ).toEqual(['message', 'error', 'messageerror']);
    },
  );

  test('disposes once, removes listeners, rejects pending requests and calls after disposal', async () => {
    const cpu = client.validateCpuInput({});
    const memory = client.validateMemoryInput({});
    const outcomes = Promise.allSettled([cpu, memory]);
    client.dispose();
    client.dispose();
    for (const outcome of await outcomes) {
      expect(outcome).toEqual({
        status: 'rejected',
        reason: expect.objectContaining({
          message: 'Validation worker has been disposed.',
        }),
      });
    }
    await expect(client.validateCpuInput({})).rejects.toThrow('disposed');
    await expect(client.validateMemoryInput({})).rejects.toThrow('disposed');
    expect(worker.requests).toHaveLength(2);
    expect(worker.terminate).toHaveBeenCalledTimes(1);
    expect(worker.removeEventListener.mock.calls.map(([type]) => type)).toEqual(
      ['message', 'error', 'messageerror'],
    );
    worker.respond({
      id: worker.requests[0].id,
      kind: 'cpu',
      status: 'success',
      result: validCpu,
    });
  });

  test('rejects a response with a mismatched operation', async () => {
    const promise = client.validateCpuInput({});
    const rejection = expect(promise).rejects.toThrow('wrong response kind');
    worker.respond({
      id: worker.requests[0].id,
      kind: 'memory',
      status: 'success',
      result: validMemory,
    });
    await rejection;
  });
});

test('correlates execution and validation, resolves engine errors and allows reuse', async () => {
  const options = { outputMode: 'summary' } as const;
  const execution = client.executeCpu(validCpu.input, options);
  const validation = client.validateCpuInput(null);
  const engineError = {
    status: 'failed',
    error: { type: 'executionLimitExceeded' },
  } as const;
  expect(worker.requests[0]).toMatchObject({
    kind: 'executeCpu',
    input: validCpu.input,
    options,
  });
  worker.respond({
    id: worker.requests[1].id,
    kind: 'cpu',
    status: 'success',
    result: validCpu,
  });
  worker.respond({
    id: worker.requests[0].id,
    kind: 'executeCpu',
    status: 'success',
    result: engineError,
  });
  await expect(execution).resolves.toEqual(engineError);
  await expect(validation).resolves.toEqual(validCpu);
  const next = client.executeCpu(validCpu.input, options);
  const malformed = {
    status: 'malformed',
    error: { message: 'bad input' },
  } as const;
  worker.respond({
    id: worker.requests[2].id,
    kind: 'executeCpu',
    status: 'success',
    result: malformed,
  });
  await expect(next).resolves.toEqual(malformed);
});

test.each(['initialization', 'execution'] as const)(
  'rejects unexpected %s execution failures',
  async (phase) => {
    const promise = client.executeCpu(validCpu.input, { outputMode: 'trace' });
    const rejection = expect(promise).rejects.toThrow(
      `${phase} failed: broken`,
    );
    worker.respond({
      id: worker.requests[0].id,
      status: 'failure',
      phase,
      message: 'broken',
    });
    await rejection;
  },
);

test('rejects pending and future execution after disposal', async () => {
  const promise = client.executeCpu(validCpu.input, { outputMode: 'trace' });
  const rejection = expect(promise).rejects.toThrow('disposed');
  client.dispose();
  await rejection;
  await expect(
    client.executeCpu(validCpu.input, { outputMode: 'summary' }),
  ).rejects.toThrow('disposed');
});

test.each(['error', 'messageerror'])(
  'rejects execution on worker %s and refuses future calls',
  async (type) => {
    const promise = client.executeCpu(validCpu.input, {
      outputMode: 'summary',
    });
    const rejection = expect(promise).rejects.toThrow();
    worker.dispatchEvent(
      type === 'error'
        ? new ErrorEvent('error', { message: 'crashed' })
        : new MessageEvent('messageerror'),
    );
    await rejection;
    await expect(
      client.executeCpu(validCpu.input, { outputMode: 'trace' }),
    ).rejects.toThrow();
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  },
);

test('rejects execution response kind mismatches and postMessage failures', async () => {
  const promise = client.executeCpu(validCpu.input, { outputMode: 'summary' });
  const rejection = expect(promise).rejects.toThrow('wrong response kind');
  worker.respond({
    id: worker.requests[0].id,
    kind: 'cpu',
    status: 'success',
    result: validCpu,
  });
  await rejection;
  worker.postMessage.mockImplementationOnce(() => {
    throw new DOMException('Cannot clone', 'DataCloneError');
  });
  await expect(
    client.executeCpu(validCpu.input, { outputMode: 'summary' }),
  ).rejects.toThrow('Cannot clone');
  expect(worker.terminate).not.toHaveBeenCalled();
});

test('correlates memory execution with CPU and validation replies and keeps expected errors usable', async () => {
  const memory = client.executeMemory(validMemory.input, {
    outputMode: 'trace',
  });
  const cpu = client.executeCpu(validCpu.input, { outputMode: 'summary' });
  const validation = client.validateMemoryInput(null);
  expect(worker.requests[0]).toMatchObject({
    kind: 'executeMemory',
    input: validMemory.input,
    options: { outputMode: 'trace' },
  });
  const failure = {
    status: 'failed',
    error: { type: 'executionLimitExceeded' },
  } as const;
  worker.respond({
    id: worker.requests[1].id,
    kind: 'executeCpu',
    status: 'success',
    result: failure,
  });
  worker.respond({
    id: worker.requests[2].id,
    kind: 'memory',
    status: 'success',
    result: validMemory,
  });
  worker.respond({
    id: worker.requests[0].id,
    kind: 'executeMemory',
    status: 'success',
    result: failure,
  });
  await expect(memory).resolves.toEqual(failure);
  await expect(cpu).resolves.toEqual(failure);
  await expect(validation).resolves.toEqual(validMemory);
  const next = client.executeMemory(validMemory.input, {
    outputMode: 'summary',
  });
  const malformed = {
    status: 'malformed',
    error: { message: 'bad input' },
  } as const;
  worker.respond({
    id: worker.requests[3].id,
    kind: 'executeMemory',
    status: 'success',
    result: malformed,
  });
  await expect(next).resolves.toEqual(malformed);
  const completed = client.executeMemory(validMemory.input, {
    outputMode: 'summary',
  });
  const result = {
    status: 'completed',
    result: {
      events: null,
      finalFrames: [],
      metrics: {
        processedReferences: 0,
        hits: 0,
        faults: 0,
        evictions: 0,
        hitRate: 0,
        faultRate: 0,
      },
    },
  } as const;
  worker.respond({
    id: worker.requests[4].id,
    kind: 'executeMemory',
    status: 'success',
    result: { ...result, result: { ...result.result, finalFrames: [] } },
  });
  await expect(completed).resolves.toEqual(result);
});

test.each(['initialization', 'execution'] as const)(
  'rejects unexpected memory %s failures',
  async (phase) => {
    const promise = client.executeMemory(validMemory.input, {
      outputMode: 'trace',
    });
    const rejection = expect(promise).rejects.toThrow(
      `${phase} failed: broken`,
    );
    worker.respond({
      id: worker.requests[0].id,
      status: 'failure',
      phase,
      message: 'broken',
    });
    await rejection;
  },
);

test.each(['error', 'messageerror', 'dispose'])(
  'memory execution rejects pending and future calls after %s',
  async (kind) => {
    const promise = client.executeMemory(validMemory.input, {
      outputMode: 'summary',
    });
    const rejection = expect(promise).rejects.toThrow();
    if (kind === 'dispose') client.dispose();
    else
      worker.dispatchEvent(
        kind === 'error'
          ? new ErrorEvent('error', { message: 'crashed' })
          : new MessageEvent('messageerror'),
      );
    await rejection;
    await expect(
      client.executeMemory(validMemory.input, { outputMode: 'trace' }),
    ).rejects.toThrow();
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  },
);

test('memory execution rejects wrong kinds and clone failures without retiring the worker', async () => {
  const promise = client.executeMemory(validMemory.input, {
    outputMode: 'summary',
  });
  const rejection = expect(promise).rejects.toThrow('wrong response kind');
  worker.respond({
    id: worker.requests[0].id,
    kind: 'memory',
    status: 'success',
    result: validMemory,
  });
  await rejection;
  worker.postMessage.mockImplementationOnce(() => {
    throw new DOMException('Cannot clone', 'DataCloneError');
  });
  await expect(
    client.executeMemory(validMemory.input, { outputMode: 'summary' }),
  ).rejects.toThrow('Cannot clone');
  expect(worker.terminate).not.toHaveBeenCalled();
});

test('generation methods correlate requests, expected errors and mixed execution responses', async () => {
  const pending = [
    client.generateCpu({
      seed: 42,
      processCount: 6,
      maxArrivalTime: 20,
      minCpuBurst: 1,
      maxCpuBurst: 9,
    }),
    client.generateCpuPreset({
      preset: 'mixedBurstLengths',
      seed: 42,
      processCount: 7,
    }),
    client.generateMemory({ seed: 42, referenceCount: 12, pageCount: 20 }),
    client.generateMemoryPattern({
      type: 'repeated',
      referenceCount: 7,
      pattern: [4, 0, 4],
    }),
    client.generateMemoryLocality({
      seed: 42,
      referenceCount: 12,
      pageCount: 20,
      workingSetSize: 4,
      phaseLength: 5,
      hotAccessPercentage: 80,
    }),
  ];
  expect(worker.requests.map((request) => request.kind)).toEqual([
    'generateCpu',
    'generateCpuPreset',
    'generateMemory',
    'generateMemoryPattern',
    'generateMemoryLocality',
  ]);
  expect(new Set(worker.requests.map((request) => request.id)).size).toBe(5);
  for (const request of [...worker.requests].reverse()) {
    if (
      request.kind === 'executeCpu' ||
      request.kind === 'executeMemory' ||
      request.kind === 'cpu' ||
      request.kind === 'memory'
    )
      throw new Error('Expected generation');
    worker.respond({
      id: request.id,
      kind: request.kind,
      status: 'success',
      result: { status: 'malformed', error: { message: request.kind } },
    });
  }
  expect((await Promise.all(pending)).map((result) => result.status)).toEqual(
    Array(5).fill('malformed'),
  );
});

test.each([
  'dispose',
  'error',
  'messageerror',
  'failure',
  'mismatch',
  'postMessage',
] as const)('generation shares %s failure handling', async (failure) => {
  if (failure === 'postMessage')
    worker.postMessage.mockImplementationOnce(() => {
      throw new Error('postMessage failed');
    });
  const pending = client.generateMemoryPattern({
    type: 'sequential',
    referenceCount: 5,
    pageCount: 3,
    startingPage: 2,
  });
  const rejected = expect(pending).rejects.toThrow();
  if (failure === 'dispose') client.dispose();
  if (failure === 'error')
    worker.dispatchEvent(new ErrorEvent('error', { message: 'broken' }));
  if (failure === 'messageerror')
    worker.dispatchEvent(new MessageEvent('messageerror'));
  if (failure === 'failure')
    worker.respond({
      id: worker.requests[0].id,
      status: 'failure',
      phase: 'initialization',
      message: 'unavailable',
    });
  if (failure === 'mismatch')
    worker.respond({
      id: worker.requests[0].id,
      status: 'success',
      kind: 'cpu',
      result: validCpu,
    });
  await rejected;
});
