import init, {
  generateCpu,
  generateCpuPreset,
  generateMemory,
  generateMemoryPattern,
  generateMemoryLocality,
  executeCpu,
  executeMemory,
  validateCpuInput,
  validateMemoryInput,
} from '../generated/wasm/kernellab_wasm';
import type { ValidationRequest, ValidationResponse } from './protocol';

let initialization: ReturnType<typeof init> | undefined;

function reply(response: ValidationResponse) {
  self.postMessage(response);
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function validate(request: ValidationRequest) {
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
    if (request.kind === 'executeCpu') {
      reply({
        id: request.id,
        kind: request.kind,
        status: 'success',
        result: executeCpu(request.input, request.options),
      });
    } else if (request.kind === 'executeMemory') {
      reply({
        id: request.id,
        kind: request.kind,
        status: 'success',
        result: executeMemory(request.input, request.options),
      });
    } else if (request.kind === 'generateCpu') {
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

self.addEventListener('message', (event: MessageEvent<ValidationRequest>) => {
  void validate(event.data);
});
