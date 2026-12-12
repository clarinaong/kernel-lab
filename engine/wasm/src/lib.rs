//! JavaScript boundary for core input validation; no browser APIs are required.

#![forbid(unsafe_code)]

use kernellab_core::{memory, scheduling};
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
import type { ValidationResult, CpuWorkload, MemoryWorkload, SchedulingValidationError, MemoryValidationError } from "../../types/generated/inputs";
"#;

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(typescript_type = "unknown")]
    pub type UnknownInput;
    #[wasm_bindgen(typescript_type = "ValidationResult<CpuWorkload, SchedulingValidationError>")]
    pub type CpuValidationResult;
    #[wasm_bindgen(typescript_type = "ValidationResult<MemoryWorkload, MemoryValidationError>")]
    pub type MemoryValidationResult;
}

fn validate<T: DeserializeOwned + Serialize, E: Serialize>(
    input: JsValue,
    validate: impl FnOnce(&T) -> Result<(), Vec<E>>,
) -> JsValue {
    // Direct struct deserialization in serde-wasm-bindgen only visits known
    // fields. Preserve every key so the core's deny_unknown_fields also applies
    // to workloads and processes, not only internally tagged algorithms.
    let decoded = serde_wasm_bindgen::from_value::<serde_value::Value>(input)
        .map_err(|error| error.to_string())
        .and_then(|value| T::deserialize(value).map_err(|error| error.to_string()));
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
