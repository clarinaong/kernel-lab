// Compile against wasm-bindgen output to check the public boundary declarations.
import {
  executeCpu,
  validateCpuInput,
  validateMemoryInput,
} from '../web/src/generated/wasm/kernellab_wasm';
import type {
  CpuWorkload,
  CpuRunResult,
  MemoryWorkload,
  SchedulingValidationError,
  MemoryValidationError,
  ValidationResult,
} from '../web/src/types/generated/inputs';

const cpu: (
  input: unknown,
) => ValidationResult<CpuWorkload, SchedulingValidationError> =
  validateCpuInput;
const memory: (
  input: unknown,
) => ValidationResult<MemoryWorkload, MemoryValidationError> =
  validateMemoryInput;
const result = cpu(null);
if (result.status === 'valid') {
  const ticks: number = result.input.contextSwitchOverhead;
  void ticks;
} else if (result.status === 'invalid') {
  const field: string = result.errors[0].field;
  void field;
} else {
  const message: string = result.error.message;
  void message;
}
void memory;

const execute: (input: unknown, options: unknown) => CpuRunResult = executeCpu;
void execute;
