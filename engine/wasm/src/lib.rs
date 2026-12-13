//! JavaScript boundary for validation and bounded CPU and memory execution.

#![forbid(unsafe_code)]

use kernellab_core::{memory, scheduling, workloads};
use serde::{Serialize, de::DeserializeOwned};
use wasm_bindgen::{JsCast, prelude::*};

/// Validation outcome. Only valid inputs are returned, with optional values normalized.
#[derive(Serialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum ValidationResult<T, E> {
    Valid { input: T },
    Invalid { errors: Vec<E> },
    Malformed { error: MalformedInput },
}

/// Deserialization failure; message is diagnostic text, not a stable error code.
#[derive(Serialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
pub struct MalformedInput {
    pub message: String,
}

#[wasm_bindgen(typescript_custom_section)]
const TYPES: &str = r#"
import type { ValidationResult, CpuWorkload, MemoryWorkload, SchedulingValidationError, MemoryValidationError, CpuRunResult, MemoryRunResult, GenerationResult, GeneratedCpuWorkload, GeneratedCpuPreset, GeneratedMemoryWorkload, GeneratedMemoryPattern, GeneratedMemoryLocality, CpuGenerationError, MemoryGenerationError } from "../../types/generated/inputs";
"#;

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(typescript_type = "CpuRunResult")]
    pub type CpuExecutionBoundaryResult;
    #[wasm_bindgen(typescript_type = "MemoryRunResult")]
    pub type MemoryExecutionBoundaryResult;
    #[wasm_bindgen(typescript_type = "GenerationResult<GeneratedCpuWorkload, CpuGenerationError>")]
    pub type CpuGenerationBoundaryResult;
    #[wasm_bindgen(typescript_type = "GenerationResult<GeneratedCpuPreset, CpuGenerationError>")]
    pub type CpuPresetBoundaryResult;
    #[wasm_bindgen(
        typescript_type = "GenerationResult<GeneratedMemoryWorkload, MemoryGenerationError>"
    )]
    pub type MemoryGenerationBoundaryResult;
    #[wasm_bindgen(
        typescript_type = "GenerationResult<GeneratedMemoryPattern, MemoryGenerationError>"
    )]
    pub type MemoryPatternBoundaryResult;
    #[wasm_bindgen(
        typescript_type = "GenerationResult<GeneratedMemoryLocality, MemoryGenerationError>"
    )]
    pub type MemoryLocalityBoundaryResult;
    #[wasm_bindgen(typescript_type = "unknown")]
    pub type UnknownInput;
    #[wasm_bindgen(typescript_type = "ValidationResult<CpuWorkload, SchedulingValidationError>")]
    pub type CpuValidationResult;
    #[wasm_bindgen(typescript_type = "ValidationResult<MemoryWorkload, MemoryValidationError>")]
    pub type MemoryValidationResult;
}

fn decode<T: DeserializeOwned>(input: JsValue) -> Result<T, String> {
    // Direct struct deserialization in serde-wasm-bindgen only visits known
    // fields. Preserve every key so the core's deny_unknown_fields also applies
    // to workloads and processes, not only internally tagged algorithms.
    serde_wasm_bindgen::from_value::<serde_value::Value>(input)
        .map_err(|error| error.to_string())
        .and_then(|value| T::deserialize(value).map_err(|error| error.to_string()))
}

fn validate<T: DeserializeOwned + Serialize, E: Serialize>(
    input: JsValue,
    validate: impl FnOnce(&T) -> Result<(), Vec<E>>,
) -> JsValue {
    let decoded = decode(input);
    let result = match decoded {
        Ok(input) => match validate(&input) {
            Ok(()) => ValidationResult::Valid { input },
            Err(errors) => ValidationResult::Invalid { errors },
        },
        Err(error) => ValidationResult::Malformed {
            error: MalformedInput { message: error },
        },
    };
    // Plain objects, number-valued integers, and explicit null for absent options
    // match the shared TypeScript declarations. All serialized types are infallible.
    result
        .serialize(&serde_wasm_bindgen::Serializer::json_compatible())
        .expect("validation result contains only serializable data")
}

/// Validate a CPU workload. Shape/type errors are data, as are semantic errors.
#[wasm_bindgen(js_name = validateCpuInput)]
pub fn validate_cpu_input(input: UnknownInput) -> CpuValidationResult {
    validate(input.into(), scheduling::CpuWorkload::validate).unchecked_into()
}

/// Validate page replacement inputs without allocating frames or running a policy.
#[wasm_bindgen(js_name = validateMemoryInput)]
pub fn validate_memory_input(input: UnknownInput) -> MemoryValidationResult {
    validate(input.into(), memory::MemoryWorkload::validate).unchecked_into()
}

/// Expected engine failures are data; unexpected traps remain worker failures.
#[derive(Serialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum CpuRunResult {
    Completed {
        result: Box<scheduling::CpuExecutionResult>,
    },
    Failed {
        error: scheduling::ExecutionError,
    },
    Malformed {
        error: MalformedInput,
    },
}

// Browser resource caps, independent of policy semantics or simulated duration.
// Both modes consume steps; trace mode additionally caps retained events, intervals, and inspection entries.
const BROWSER_LIMITS: scheduling::CpuExecutionLimits = scheduling::CpuExecutionLimits {
    scheduling_steps: 100_000,
    trace_records: 100_000,
};

/// Run the Rust scheduler with fixed browser limits and serialize one completed result.
#[wasm_bindgen(js_name = executeCpu)]
pub fn execute_cpu(input: UnknownInput, options: UnknownInput) -> CpuExecutionBoundaryResult {
    let decoded = decode::<scheduling::CpuWorkload>(input.into()).and_then(|workload| {
        decode::<scheduling::CpuExecutionOptions>(options.into()).map(|options| (workload, options))
    });
    let result = match decoded {
        Ok((workload, options)) => {
            match scheduling::execute_cpu_with_limits(&workload, options, BROWSER_LIMITS) {
                Ok(result) => CpuRunResult::Completed {
                    result: Box::new(result),
                },
                Err(error) => CpuRunResult::Failed { error },
            }
        }
        Err(message) => CpuRunResult::Malformed {
            error: MalformedInput { message },
        },
    };
    result
        .serialize(&serde_wasm_bindgen::Serializer::json_compatible())
        .expect("CPU result contains only serializable data")
        .unchecked_into()
}

/// Expected memory failures use the same boundary convention as CPU execution.
#[derive(Serialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum MemoryRunResult {
    Completed {
        result: Box<memory::MemoryExecutionResult>,
    },
    Failed {
        error: memory::ExecutionError,
    },
    Malformed {
        error: MalformedInput,
    },
}

// Fixed browser budgets, not policy rules or a workload-support promise.
const MEMORY_BROWSER_LIMITS: memory::MemoryExecutionLimits = memory::MemoryExecutionLimits {
    processing_steps: 100_000,
    trace_records: 100_000,
};

/// Execute the Rust memory engine in the worker and serialize one complete result.
#[wasm_bindgen(js_name = executeMemory)]
pub fn execute_memory(input: UnknownInput, options: UnknownInput) -> MemoryExecutionBoundaryResult {
    let input: JsValue = input.into();
    // Reject oversized arrays before serde copies the reference list into Rust.
    // This resource check intentionally precedes shape/semantic validation for
    // oversized inputs, just as the bounded engine checks before allocations.
    let oversized = js_sys::Reflect::get(&input, &JsValue::from_str("references"))
        .ok()
        .and_then(|references| {
            references
                .dyn_ref::<js_sys::Array>()
                .map(|array| u64::from(array.length()) > MEMORY_BROWSER_LIMITS.processing_steps)
        })
        .unwrap_or(false);
    let result = if oversized {
        MemoryRunResult::Failed {
            error: memory::ExecutionError::ExecutionLimitExceeded {},
        }
    } else {
        match decode::<memory::MemoryWorkload>(input).and_then(|workload| {
            decode::<memory::MemoryExecutionOptions>(options.into())
                .map(|options| (workload, options))
        }) {
            Ok((workload, options)) => {
                match memory::execute_memory_with_limits(&workload, options, MEMORY_BROWSER_LIMITS)
                {
                    Ok(result) => MemoryRunResult::Completed {
                        result: Box::new(result),
                    },
                    Err(error) => MemoryRunResult::Failed { error },
                }
            }
            Err(message) => MemoryRunResult::Malformed {
                error: MalformedInput { message },
            },
        }
    };
    result
        .serialize(&serde_wasm_bindgen::Serializer::json_compatible())
        .expect("memory result contains only serializable data")
        .unchecked_into()
}

/// Atomic generation outcome with the same failure convention as execution.
#[derive(Serialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum GenerationResult<T, E> {
    Completed { result: T },
    Failed { error: E },
    Malformed { error: MalformedInput },
}

fn generate<C: DeserializeOwned, T: Serialize, E: Serialize>(
    input: JsValue,
    generate: impl FnOnce(&C) -> Result<T, E>,
) -> JsValue {
    let result = match decode::<C>(input) {
        Ok(config) => match generate(&config) {
            Ok(result) => GenerationResult::Completed { result },
            Err(error) => GenerationResult::Failed { error },
        },
        Err(message) => GenerationResult::Malformed {
            error: MalformedInput { message },
        },
    };
    result
        .serialize(&serde_wasm_bindgen::Serializer::json_compatible())
        .expect("generation result contains only serializable data")
}

/// Generate a complete workload; core validation precedes output allocation.
#[wasm_bindgen(js_name = generateCpu)]
pub fn generate_cpu(input: UnknownInput) -> CpuGenerationBoundaryResult {
    generate(input.into(), workloads::generate_cpu).unchecked_into()
}

/// Generate a complete workload; core validation precedes output allocation.
#[wasm_bindgen(js_name = generateCpuPreset)]
pub fn generate_cpu_preset(input: UnknownInput) -> CpuPresetBoundaryResult {
    generate(input.into(), workloads::generate_cpu_preset).unchecked_into()
}

/// Generate a complete workload; core validation precedes output allocation.
#[wasm_bindgen(js_name = generateMemory)]
pub fn generate_memory(input: UnknownInput) -> MemoryGenerationBoundaryResult {
    generate(input.into(), workloads::generate_memory).unchecked_into()
}

/// Generate a complete workload; core validation precedes output allocation.
#[wasm_bindgen(js_name = generateMemoryLocality)]
pub fn generate_memory_locality(input: UnknownInput) -> MemoryLocalityBoundaryResult {
    generate(input.into(), workloads::generate_memory_locality).unchecked_into()
}

/// Bound a supplied repeated pattern before deserialization copies its array.
#[wasm_bindgen(js_name = generateMemoryPattern)]
pub fn generate_memory_pattern(input: UnknownInput) -> MemoryPatternBoundaryResult {
    let input: JsValue = input.into();
    let oversized = js_sys::Reflect::get(&input, &JsValue::from_str("pattern"))
        .ok()
        .and_then(|pattern| {
            pattern
                .dyn_ref::<js_sys::Array>()
                .map(|array| u64::from(array.length()) > workloads::MAX_GENERATED_REFERENCES)
        })
        .unwrap_or(false);
    if oversized {
        let result: GenerationResult<
            workloads::GeneratedMemoryPattern,
            workloads::MemoryGenerationError,
        > = GenerationResult::Failed {
            error: workloads::MemoryGenerationError::InvalidConfiguration {
                errors: vec![workloads::MemoryGenerationValidationError {
                    field: "/pattern".into(),
                    code: workloads::MemoryGenerationValidationCode::ExceedsPatternLimit,
                }],
            },
        };
        return result
            .serialize(&serde_wasm_bindgen::Serializer::json_compatible())
            .expect("generation failure contains only serializable data")
            .unchecked_into();
    }
    generate(input, workloads::generate_memory_pattern).unchecked_into()
}
