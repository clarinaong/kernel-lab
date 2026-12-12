//! Versioned, browser-independent generation of CPU process inputs, without scheduling.

use rand_chacha::ChaCha8Rng;
use rand_chacha::rand_core::{RngCore, SeedableRng};
use serde::{Deserialize, Serialize};

use crate::scheduling::{MAX_SAFE_INTEGER, ProcessInput, ValidationError, validate_processes};

mod memory;
pub use memory::*;

mod presets;
pub use presets::{
    CPU_PRESET_VERSION, CpuPreset, CpuPresetConfig, GeneratedCpuPreset, generate_cpu_preset,
};

/// Allocation limit for generation, independent of scheduler performance guarantees.
pub const MAX_GENERATED_PROCESSES: u64 = 10_000;

/// Reproduction contract: ChaCha8, little-endian seed expansion, rejection sampling,
/// arrival-before-burst draws, and generation-order identifiers. Changes to any of
/// these rules require a new generator version rather than changing this version.
pub const CPU_GENERATOR_VERSION: &str = "cpu-chacha8-v1";

/// Algorithm-independent CPU generation settings. Semantic validation is explicit.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CpuGenerationConfig {
    /// Integer seed in `[0, MAX_SAFE_INTEGER]`; zero is valid.
    pub seed: u64,
    /// Number of processes in `[0, 10_000]`; zero returns an empty process list.
    pub process_count: u64,
    /// Inclusive upper arrival bound in `[0, MAX_SAFE_INTEGER]`.
    pub max_arrival_time: u64,
    /// Inclusive lower burst bound in `[1, MAX_SAFE_INTEGER]`.
    pub min_cpu_burst: u64,
    /// Inclusive upper burst bound, at least `min_cpu_burst` and JavaScript-safe.
    pub max_cpu_burst: u64,
}

/// Generated inputs in generation order, with everything needed to reproduce them.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GeneratedCpuWorkload {
    pub config: CpuGenerationConfig,
    pub generator_version: String,
    /// Identifiers are exactly `P1`, `P2`, ...; processes are never arrival-sorted.
    pub processes: Vec<ProcessInput>,
}

/// Generation configuration constraints, serialized like existing validation codes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
pub enum CpuGenerationValidationCode {
    MustBePositive,
    ExceedsMaxSafeInteger,
    ExceedsProcessLimit,
    InvalidBurstRange,
}

/// A configuration issue addressed by an RFC 6901 JSON Pointer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CpuGenerationValidationError {
    pub field: String,
    pub code: CpuGenerationValidationCode,
}

/// Generation fails atomically: no partial process list is returned.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum CpuGenerationError {
    InvalidConfiguration {
        errors: Vec<CpuGenerationValidationError>,
    },
    /// Existing process validation, including checked, JavaScript-safe burst totals.
    InvalidProcesses { errors: Vec<ValidationError> },
}

impl std::fmt::Display for CpuGenerationError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(match self {
            Self::InvalidConfiguration { .. } => "Invalid CPU generation configuration.",
            Self::InvalidProcesses { .. } => "Generated CPU processes exceed workload limits.",
        })
    }
}

impl std::error::Error for CpuGenerationError {}

fn check_generation_value(
    errors: &mut Vec<CpuGenerationValidationError>,
    field: &str,
    value: u64,
    positive: bool,
) {
    use CpuGenerationValidationCode as Code;
    let code = if positive && value == 0 {
        Some(Code::MustBePositive)
    } else if value > MAX_SAFE_INTEGER {
        Some(Code::ExceedsMaxSafeInteger)
    } else if field == "/processCount" && value > MAX_GENERATED_PROCESSES {
        Some(Code::ExceedsProcessLimit)
    } else {
        None
    };
    if let Some(code) = code {
        errors.push(CpuGenerationValidationError {
            field: field.into(),
            code,
        });
    }
}

fn validate_seed_and_count(seed: u64, count: u64) -> Vec<CpuGenerationValidationError> {
    let mut errors = Vec::new();
    check_generation_value(&mut errors, "/seed", seed, false);
    check_generation_value(&mut errors, "/processCount", count, false);
    errors
}

// Shared seed expansion and draw encoding for uniform and preset generation.
fn seeded_draws(seed: u64) -> impl FnMut() -> u64 {
    let mut key = [0_u8; 32];
    key[..8].copy_from_slice(&seed.to_le_bytes());
    let mut rng = ChaCha8Rng::from_seed(key);
    move || {
        let low = u64::from(rng.next_u32());
        let high = u64::from(rng.next_u32());
        low | (high << 32)
    }
}

impl CpuGenerationConfig {
    /// Collects issues in seed/count/arrival/minimum/maximum/range order, even for
    /// zero processes. Excessive counts are rejected before process allocation.
    pub fn validate(&self) -> Result<(), Vec<CpuGenerationValidationError>> {
        use CpuGenerationValidationCode as Code;
        let mut errors = validate_seed_and_count(self.seed, self.process_count);
        for (field, value, positive) in [
            ("/maxArrivalTime", self.max_arrival_time, false),
            ("/minCpuBurst", self.min_cpu_burst, true),
            ("/maxCpuBurst", self.max_cpu_burst, true),
        ] {
            check_generation_value(&mut errors, field, value, positive);
        }
        if self.max_cpu_burst < self.min_cpu_burst {
            errors.push(CpuGenerationValidationError {
                field: "/maxCpuBurst".into(),
                code: Code::InvalidBurstRange,
            });
        }
        if errors.is_empty() {
            Ok(())
        } else {
            Err(errors)
        }
    }
}

// For validated inclusive bounds, width is in [1, 2^53]. Reject the first
// 2^64 mod width outputs so the accepted domain is a multiple of width.
// Each accepted residue is equally likely; even a singleton range consumes a draw.
fn sample_inclusive(mut next: impl FnMut() -> u64, min: u64, max: u64) -> u64 {
    let width = max - min + 1;
    let threshold = ((1_u128 << 64) % u128::from(width)) as u64;
    loop {
        let draw = next();
        if draw >= threshold {
            return min + draw % width;
        }
    }
}

/// Generates CPU inputs only; does not select or execute a scheduling algorithm.
///
/// Version [`CPU_GENERATOR_VERSION`] encodes the seed into the first eight bytes
/// of ChaCha8's 32-byte key in little-endian order, filling the rest with zeroes.
/// ChaCha8 starts at stream zero and word position zero. Each 64-bit draw combines
/// two consecutive 32-bit words, low word first. Integer rejection sampling draws
/// each arrival uniformly from `[0, max_arrival_time]`, then each burst uniformly
/// from `[min_cpu_burst, max_cpu_burst]`. Rejected draws are retried immediately.
/// No floating point, entropy source, platform clock, or scheduler is used.
///
/// Validation precedes allocation. The returned list also passes existing CPU
/// process validation, including checked total burst duration at most 2^53 - 1.
pub fn generate_cpu(
    config: &CpuGenerationConfig,
) -> Result<GeneratedCpuWorkload, CpuGenerationError> {
    config
        .validate()
        .map_err(|errors| CpuGenerationError::InvalidConfiguration { errors })?;
    let mut next = seeded_draws(config.seed);
    let mut processes = Vec::with_capacity(config.process_count as usize);
    for index in 0..config.process_count {
        let arrival_time = sample_inclusive(&mut next, 0, config.max_arrival_time);
        let cpu_burst = sample_inclusive(&mut next, config.min_cpu_burst, config.max_cpu_burst);
        processes.push(ProcessInput {
            id: format!("P{}", index + 1),
            arrival_time,
            cpu_burst,
        });
    }
    let errors = validate_processes(&processes);
    if !errors.is_empty() {
        return Err(CpuGenerationError::InvalidProcesses { errors });
    }
    Ok(GeneratedCpuWorkload {
        config: config.clone(),
        generator_version: CPU_GENERATOR_VERSION.into(),
        processes,
    })
}

#[cfg(test)]
mod tests {
    use super::sample_inclusive;

    #[test]
    fn sampling_rejects_the_biased_prefix_and_consumes_singleton_draws() {
        // 2^64 mod 10 = 6: outputs 0..6 must be rejected, 6 is accepted.
        let mut draws = [0, 5, 6, u64::MAX].into_iter();
        assert_eq!(sample_inclusive(|| draws.next().unwrap(), 10, 19), 16);
        assert_eq!(sample_inclusive(|| draws.next().unwrap(), 7, 7), 7);
        assert_eq!(draws.next(), None);
        assert_eq!(
            sample_inclusive(|| u64::MAX, 0, crate::scheduling::MAX_SAFE_INTEGER),
            crate::scheduling::MAX_SAFE_INTEGER
        );
        assert_eq!(
            sample_inclusive(|| 0, 0, crate::scheduling::MAX_SAFE_INTEGER),
            0
        );
    }
}
