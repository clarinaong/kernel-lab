import type { ExecutionProgress } from '../types/generated/inputs';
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
export type ExecutionContext = { comparisonId: string; jobId: string };
export type ExecutionControl = ExecutionContext & {
  onProgress: (progress: ExecutionProgress) => void;
};
export type ValidationRequest =
  | { id: string; kind: 'cancel'; comparisonId?: string }
  | {
      [K in GenerationKind]: { id: string; kind: K; input: unknown };
    }[GenerationKind]
  | {
      id: string;
      kind: 'executeMemory';
      input: unknown;
      options: MemoryExecutionOptions;
      context?: ExecutionContext;
    }
  | {
      id: string;
      kind: 'executeCpu';
      input: unknown;
      options: CpuExecutionOptions;
      context?: ExecutionContext;
    }
  | {
      id: string;
      kind: 'cpu' | 'memory';
      input: unknown;
    };

export type ValidationResponse =
  | {
      id: string;
      status: 'progress';
      context: ExecutionContext;
      progress: ExecutionProgress;
    }
  | { id: string; status: 'cancelled' }
  | { id: string; kind: 'cancel'; status: 'acknowledged' }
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
