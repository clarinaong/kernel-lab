import type {
  GenerationResult,
  CpuGenerationConfig,
  GeneratedCpuWorkload,
  CpuGenerationError,
  CpuPresetConfig,
  GeneratedCpuPreset,
  MemoryGenerationConfig,
  GeneratedMemoryWorkload,
  MemoryGenerationError,
  MemoryPatternConfig,
  GeneratedMemoryPattern,
  MemoryLocalityConfig,
  GeneratedMemoryLocality,
} from '../types/generated/inputs';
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
      [K in GenerationKind]: { id: string; kind: K; input: unknown };
    }[GenerationKind]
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
      [K in GenerationKind]: {
        id: string;
        status: 'success';
        kind: K;
        result: GenerationOperations[K]['result'];
      };
    }[GenerationKind]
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

export type GenerationOperations = {
  generateCpu: {
    input: CpuGenerationConfig;
    result: GenerationResult<GeneratedCpuWorkload, CpuGenerationError>;
  };
  generateCpuPreset: {
    input: CpuPresetConfig;
    result: GenerationResult<GeneratedCpuPreset, CpuGenerationError>;
  };
  generateMemory: {
    input: MemoryGenerationConfig;
    result: GenerationResult<GeneratedMemoryWorkload, MemoryGenerationError>;
  };
  generateMemoryPattern: {
    input: MemoryPatternConfig;
    result: GenerationResult<GeneratedMemoryPattern, MemoryGenerationError>;
  };
  generateMemoryLocality: {
    input: MemoryLocalityConfig;
    result: GenerationResult<GeneratedMemoryLocality, MemoryGenerationError>;
  };
};
export type GenerationKind = keyof GenerationOperations;
