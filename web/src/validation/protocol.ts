import type {
  CpuWorkload,
  CpuExecutionOptions,
  CpuRunResult,
  MemoryRunResult,
  MemoryExecutionOptions,
  MemoryWorkload,
  SchedulingValidationError,
  MemoryValidationError,
  ValidationResult,
} from '../types/generated/inputs';

export type CpuValidationResult = ValidationResult<
  CpuWorkload,
  SchedulingValidationError
>;
export type MemoryValidationResult = ValidationResult<
  MemoryWorkload,
  MemoryValidationError
>;

// Inputs are unknown so malformed values can reach Rust's input boundary too.
export type ValidationRequest =
  | {
      id: string;
      kind: 'executeMemory';
      input: unknown;
      options: MemoryExecutionOptions;
    }
  | {
      id: string;
      kind: 'executeCpu';
      input: unknown;
      options: CpuExecutionOptions;
    }
  | {
      id: string;
      kind: 'cpu' | 'memory';
      input: unknown;
    };

export type ValidationResponse =
  | {
      id: string;
      status: 'success';
      kind: 'executeMemory';
      result: MemoryRunResult;
    }
  | { id: string; status: 'success'; kind: 'executeCpu'; result: CpuRunResult }
  | { id: string; status: 'success'; kind: 'cpu'; result: CpuValidationResult }
  | {
      id: string;
      status: 'success';
      kind: 'memory';
      result: MemoryValidationResult;
    }
  | {
      id: string;
      status: 'failure';
      phase: 'initialization' | 'execution';
      message: string;
    };
