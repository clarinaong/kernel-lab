//! Synthetic page identifiers, not measured addresses or operating-system activity.
use super::{sample_inclusive, seeded_draws};
use crate::memory::MAX_SAFE_INTEGER;
use serde::{Deserialize, Serialize};

/// Generator allocation limit, not a measured simulation support guarantee.
pub const MAX_GENERATED_REFERENCES: u64 = 100_000;
/// ChaCha8, explicit little-endian seed expansion, rejection sampling, reference-order draws.
pub const MEMORY_GENERATOR_VERSION: &str = "memory-uniform-chacha8-v1";

/// Algorithm- and frame-independent uniform generation settings.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MemoryGenerationConfig {
    /// JavaScript-safe unsigned seed, including zero.
    pub seed: u64,
    /// Zero through 100,000 references, checked before allocation.
    pub reference_count: u64,
    /// Positive JavaScript-safe page count; identifiers lie in [0, page_count).
    pub page_count: u64,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GeneratedMemoryWorkload {
    pub config: MemoryGenerationConfig,
    pub generator_version: String,
    pub references: Vec<u64>,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
pub enum MemoryGenerationValidationCode {
    MustBePositive,
    ExceedsMaxSafeInteger,
    ExceedsReferenceLimit,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MemoryGenerationValidationError {
    pub field: String,
    pub code: MemoryGenerationValidationCode,
}
/// Atomic failure: no partial reference string is returned.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum MemoryGenerationError {
    InvalidConfiguration {
        errors: Vec<MemoryGenerationValidationError>,
    },
    AllocationFailed {},
}
impl std::fmt::Display for MemoryGenerationError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Self::InvalidConfiguration { .. } => "Invalid memory generation configuration.",
            Self::AllocationFailed {} => "Could not allocate generated references.",
        })
    }
}
impl std::error::Error for MemoryGenerationError {}
impl MemoryGenerationConfig {
    /// Reports seed, reference count, then page count issues, including on empty output.
    pub fn validate(&self) -> Result<(), Vec<MemoryGenerationValidationError>> {
        use MemoryGenerationValidationCode as Code;
        let mut errors = Vec::new();
        for (field, value) in [
            ("/seed", self.seed),
            ("/referenceCount", self.reference_count),
            ("/pageCount", self.page_count),
        ] {
            let code = if field == "/pageCount" && value == 0 {
                Some(Code::MustBePositive)
            } else if value > MAX_SAFE_INTEGER {
                Some(Code::ExceedsMaxSafeInteger)
            } else if field == "/referenceCount" && value > MAX_GENERATED_REFERENCES {
                Some(Code::ExceedsReferenceLimit)
            } else {
                None
            };
            if let Some(code) = code {
                errors.push(MemoryGenerationValidationError {
                    field: field.into(),
                    code,
                });
            }
        }
        if errors.is_empty() {
            Ok(())
        } else {
            Err(errors)
        }
    }
}
/// Materializes independent uniform samples in reference order from [0, page_count).
/// Reuses CPU ChaCha8 seed expansion: seed's eight little-endian bytes followed by
/// 24 zero bytes, stream/word zero; each u64 draw takes low then high u32 words.
/// Samples use inclusive [0, page_count - 1] integer rejection sampling. Rejections
/// retry immediately, and even a single-page range consumes one accepted draw.
/// Version changes are required if these reproducibility rules change. Allocation
/// depends only on validated reference count, never page count; zero draws for empty output.
pub fn generate_memory(
    config: &MemoryGenerationConfig,
) -> Result<GeneratedMemoryWorkload, MemoryGenerationError> {
    config
        .validate()
        .map_err(|errors| MemoryGenerationError::InvalidConfiguration { errors })?;
    let count = usize::try_from(config.reference_count)
        .map_err(|_| MemoryGenerationError::AllocationFailed {})?;
    let mut references = Vec::new();
    references
        .try_reserve_exact(count)
        .map_err(|_| MemoryGenerationError::AllocationFailed {})?;
    let mut next = seeded_draws(config.seed);
    for _ in 0..count {
        references.push(sample_inclusive(&mut next, 0, config.page_count - 1));
    }
    Ok(GeneratedMemoryWorkload {
        config: config.clone(),
        generator_version: MEMORY_GENERATOR_VERSION.into(),
        references,
    })
}
