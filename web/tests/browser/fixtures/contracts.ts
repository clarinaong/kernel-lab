import init, * as wasm from '../../../src/generated/wasm/kernellab_wasm';

export async function direct(kind: string, input: unknown, options?: unknown) {
  await init();
  if (kind === 'cpu' || kind === 'memory') {
    const oneShot =
      kind === 'cpu'
        ? wasm.executeCpu(input, options)
        : wasm.executeMemory(input, options);
    const chunks = [1, 7, 256].map((budget) => {
      const session =
        kind === 'cpu'
          ? new wasm.CpuExecutionSession(input, options)
          : new wasm.MemoryExecutionSession(input, options);
      try {
        let previous = 0;
        for (let iteration = 0; iteration < 100_000; iteration++) {
          const update = session.advance(budget);
          if (update.progress.workUnits - previous > budget)
            throw new Error('Chunk budget exceeded');
          previous = update.progress.workUnits;
          if (update.result !== null) return update.result;
        }
        throw new Error('Session did not terminate');
      } finally {
        session.dispose();
        session.free();
      }
    });
    return { oneShot, chunks };
  }
  switch (kind) {
    case 'generateCpu':
      return wasm.generateCpu(input);
    case 'generateCpuPreset':
      return wasm.generateCpuPreset(input);
    case 'generateMemory':
      return wasm.generateMemory(input);
    case 'generateMemoryPattern':
      return wasm.generateMemoryPattern(input);
    case 'generateMemoryLocality':
      return wasm.generateMemoryLocality(input);
    default:
      throw new Error(`Unsupported contract: ${kind}`);
  }
}
