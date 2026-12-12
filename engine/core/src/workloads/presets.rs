//! Synthetic CPU-only presets, independent of scheduler settings. These are not
//! measurements of real processes and do not guarantee any algorithm performs best.

use serde::{Deserialize, Serialize};

use super::{
    CPU_GENERATOR_VERSION, CpuGenerationError, CpuGenerationValidationError, sample_inclusive,
    seeded_draws, validate_seed_and_count,
};
use crate::scheduling::{
    MAX_SAFE_INTEGER, ProcessInput, ValidationCode, ValidationError, validate_processes,
};

/// Version of the fixed preset ranges, mixture choices, grouping, and draw order.
/// Tuning any of these requires a new version; the PRNG/sampler version is recorded
/// separately as [`CPU_GENERATOR_VERSION`].
pub const CPU_PRESET_VERSION: &str = "cpu-presets-v1";

/// Named synthetic CPU-only inputs. No preset models I/O or promises a policy ranking.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum CpuPreset {
    /// Arrival zero; uniform bursts in `[20, 100]`.
    CpuBoundBatch,
    /// Uniform arrivals in `[0, 100]`, bursts in `[1, 100]`.
    /// “Mixed” refers to CPU burst lengths, not a mixture of CPU and I/O work.
    MixedBurstLengths,
    /// Uniform arrivals in `[0, 100]`; four of five selector values choose `[1, 5]`
    /// bursts, and the fifth chooses `[20, 100]`.
    ShortJobHeavy,
    /// Uniform arrivals in `[0, 100]`; four of five selector values choose `[20, 100]`
    /// bursts, and the fifth chooses `[1, 5]`.
    LongJobHeavy,
    /// Groups of five in generation order arrive at `group * 20 + jitter`, with
    /// independent uniform jitter in `[0, 2]` and bursts in `[1, 20]`.
    BurstyArrivals,
}

/// Algorithm-independent preset request. Unknown fields and identifiers are rejected
/// during deserialization; call [`Self::validate`] for seed/count constraints.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CpuPresetConfig {
    pub preset: CpuPreset,
    /// Integer in `[0, MAX_SAFE_INTEGER]`, using the uniform generator's seed rules.
    pub seed: u64,
    /// Integer in `[0, 10_000]`; zero and partial final groups are supported.
    pub process_count: u64,
}

impl CpuPresetConfig {
    /// Reuses uniform generation's seed/count checks, before allocating process inputs.
    /// Errors are ordered by seed then count and addressed by JSON Pointer.
    pub fn validate(&self) -> Result<(), Vec<CpuGenerationValidationError>> {
        let errors = validate_seed_and_count(self.seed, self.process_count);
        if errors.is_empty() {
            Ok(())
        } else {
            Err(errors)
        }
    }
}

/// Materialized processes with the request and both reproduction versions.
/// Processes retain generation order and exact identifiers `P1`, `P2`, ... .
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GeneratedCpuPreset {
    pub config: CpuPresetConfig,
    pub generator_version: String,
    pub preset_version: String,
    pub processes: Vec<ProcessInput>,
}

/// Generates a synthetic CPU-only preset without choosing or running a scheduler.
/// Ranges are inclusive and use the existing unbiased integer sampler and explicit
/// seed expansion documented on [`super::generate_cpu`]. Draw order per process:
///
/// - CPU-bound batch: arrival from `[0, 0]` (consumes a draw), then burst `[20, 100]`.
/// - Mixed burst lengths: arrival `[0, 100]`, then burst `[1, 100]`.
/// - Short/long-job-heavy: arrival `[0, 100]`, selector `[0, 4]`, then burst from
///   the selected range. Selectors 0–3 choose the predominant range; 4 chooses the
///   other range. No unused alternative burst is sampled.
/// - Bursty arrivals: jitter `[0, 2]`, then burst `[1, 20]`. For zero-based process
///   index `i`, arrival is `(i / 5) * 20 + jitter`, using checked safe-integer math.
///
/// Rejected sampler draws are retried immediately. Processes are never arrival-sorted.
/// Validation precedes allocation, and existing CPU process validation runs before
/// returning a complete result. No partial workload is returned on error.
pub fn generate_cpu_preset(
    config: &CpuPresetConfig,
) -> Result<GeneratedCpuPreset, CpuGenerationError> {
    config
        .validate()
        .map_err(|errors| CpuGenerationError::InvalidConfiguration { errors })?;
    let mut next = seeded_draws(config.seed);
    let mut processes = Vec::with_capacity(config.process_count as usize);
    for index in 0..config.process_count {
        let arrival_time = match config.preset {
            CpuPreset::CpuBoundBatch => sample_inclusive(&mut next, 0, 0),
            CpuPreset::BurstyArrivals => {
                let jitter = sample_inclusive(&mut next, 0, 2);
                (index / 5)
                    .checked_mul(20)
                    .and_then(|base| base.checked_add(jitter))
                    .filter(|&arrival| arrival <= MAX_SAFE_INTEGER)
                    .ok_or_else(|| CpuGenerationError::InvalidProcesses {
                        errors: vec![ValidationError {
                            field: format!("/processes/{index}/arrivalTime"),
                            code: ValidationCode::ExceedsMaxSafeInteger,
                        }],
                    })?
            }
            _ => sample_inclusive(&mut next, 0, 100),
        };
        let (min, max) = match config.preset {
            CpuPreset::CpuBoundBatch => (20, 100),
            CpuPreset::MixedBurstLengths => (1, 100),
            CpuPreset::ShortJobHeavy | CpuPreset::LongJobHeavy => {
                let selector = sample_inclusive(&mut next, 0, 4);
                let short = (selector < 4) == (config.preset == CpuPreset::ShortJobHeavy);
                if short { (1, 5) } else { (20, 100) }
            }
            CpuPreset::BurstyArrivals => (1, 20),
        };
        let cpu_burst = sample_inclusive(&mut next, min, max);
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
    Ok(GeneratedCpuPreset {
        config: config.clone(),
        generator_version: CPU_GENERATOR_VERSION.into(),
        preset_version: CPU_PRESET_VERSION.into(),
        processes,
    })
}
