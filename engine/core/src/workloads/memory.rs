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
    InvalidStartingPage,
    EmptyPattern,
    ExceedsPatternLimit,
    InvalidWorkingSetSize,
    InvalidPercentage,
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

/// Seed-free patterns; uniform generation retains its existing separate interface.
/// Sequential wraps at page_count; repeated preserves duplicates and supplied order.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum MemoryPatternConfig {
    Sequential {
        reference_count: u64,
        page_count: u64,
        starting_page: u64,
    },
    Repeated {
        reference_count: u64,
        pattern: Vec<u64>,
    },
}
/// Materialized seed-free pattern with tagged identity and reproducibility metadata.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GeneratedMemoryPattern {
    pub config: MemoryPatternConfig,
    pub generator_version: String,
    pub references: Vec<u64>,
}
/// Wrapping and repetition rules for the seed-free patterns.
pub const MEMORY_PATTERN_VERSION: &str = "memory-patterns-v1";

fn pattern_issue(
    errors: &mut Vec<MemoryGenerationValidationError>,
    field: String,
    code: MemoryGenerationValidationCode,
) {
    errors.push(MemoryGenerationValidationError { field, code });
}
impl MemoryPatternConfig {
    fn reference_count(&self) -> u64 {
        match self {
            Self::Sequential {
                reference_count, ..
            }
            | Self::Repeated {
                reference_count, ..
            } => *reference_count,
        }
    }
    /// Validates even empty output, before allocating references. Both output and
    /// supplied pattern are limited to 100,000 entries; page errors use indexed paths.
    pub fn validate(&self) -> Result<(), Vec<MemoryGenerationValidationError>> {
        use MemoryGenerationValidationCode as Code;
        // Reuse uniform count and safe-integer validation without sampling.
        let mut errors = MemoryGenerationConfig {
            seed: 0,
            reference_count: self.reference_count(),
            page_count: 1,
        }
        .validate()
        .err()
        .unwrap_or_default();
        match self {
            Self::Sequential {
                page_count,
                starting_page,
                ..
            } => {
                let page_errors = MemoryGenerationConfig {
                    seed: 0,
                    reference_count: 0,
                    page_count: *page_count,
                }
                .validate()
                .err()
                .unwrap_or_default();
                errors.extend(page_errors);
                if *starting_page > MAX_SAFE_INTEGER {
                    pattern_issue(
                        &mut errors,
                        "/startingPage".into(),
                        Code::ExceedsMaxSafeInteger,
                    );
                } else if starting_page >= page_count {
                    pattern_issue(
                        &mut errors,
                        "/startingPage".into(),
                        Code::InvalidStartingPage,
                    );
                }
            }
            Self::Repeated { pattern, .. } => {
                if pattern.is_empty() {
                    pattern_issue(&mut errors, "/pattern".into(), Code::EmptyPattern);
                }
                if u64::try_from(pattern.len()).map_or(true, |n| n > MAX_GENERATED_REFERENCES) {
                    pattern_issue(&mut errors, "/pattern".into(), Code::ExceedsPatternLimit);
                }
                for (index, &page) in pattern.iter().enumerate() {
                    if page > MAX_SAFE_INTEGER {
                        pattern_issue(
                            &mut errors,
                            format!("/pattern/{index}"),
                            Code::ExceedsMaxSafeInteger,
                        );
                    }
                }
            }
        }
        if errors.is_empty() {
            Ok(())
        } else {
            Err(errors)
        }
    }
}
/// Generates exactly the requested count without randomness or unnecessary cycles.
/// Sequential increments with checked arithmetic and wraps to zero; repeated cycles
/// only as far as requested, including a partial final cycle. No page universe is
/// allocated. Zero output still requires valid bounds and a nonempty repeated pattern.
pub fn generate_memory_pattern(
    config: &MemoryPatternConfig,
) -> Result<GeneratedMemoryPattern, MemoryGenerationError> {
    config
        .validate()
        .map_err(|errors| MemoryGenerationError::InvalidConfiguration { errors })?;
    let count = usize::try_from(config.reference_count())
        .map_err(|_| MemoryGenerationError::AllocationFailed {})?;
    let mut references = Vec::new();
    references
        .try_reserve_exact(count)
        .map_err(|_| MemoryGenerationError::AllocationFailed {})?;
    match config {
        MemoryPatternConfig::Sequential {
            page_count,
            starting_page,
            ..
        } => {
            let mut page = *starting_page;
            for _ in 0..count {
                references.push(page);
                page = page
                    .checked_add(1)
                    .ok_or(MemoryGenerationError::AllocationFailed {})?;
                if page == *page_count {
                    page = 0;
                }
            }
        }
        MemoryPatternConfig::Repeated { pattern, .. } => {
            references.extend(pattern.iter().copied().cycle().take(count));
        }
    }
    Ok(GeneratedMemoryPattern {
        config: config.clone(),
        generator_version: MEMORY_PATTERN_VERSION.into(),
        references,
    })
}

/// Reproduction contract for phase-start, branch, then page draws.
pub const MEMORY_LOCALITY_VERSION: &str = "memory-locality-chacha8-v1";
/// Contiguous nonwrapping working sets changing every phase_length references.
/// Background accesses cover the entire universe and may also land in the hot set.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MemoryLocalityConfig {
    pub seed: u64,
    /// Output limit is 100,000 references, independent of simulation performance.
    pub reference_count: u64,
    pub page_count: u64,
    pub working_set_size: u64,
    /// Positive phase duration in references, not CPU time.
    pub phase_length: u64,
    /// Branch-selection percentage, not the observed proportion inside the set.
    pub hot_access_percentage: u64,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub enum MemoryLocalityPattern {
    LocalityHeavy,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GeneratedMemoryLocality {
    pub config: MemoryLocalityConfig,
    pub pattern: MemoryLocalityPattern,
    pub generator_version: String,
    pub references: Vec<u64>,
}
impl MemoryLocalityConfig {
    /// Validates every setting even for empty output, before reference allocation.
    pub fn validate(&self) -> Result<(), Vec<MemoryGenerationValidationError>> {
        use MemoryGenerationValidationCode as Code;
        let mut errors = MemoryGenerationConfig {
            seed: self.seed,
            reference_count: self.reference_count,
            page_count: self.page_count,
        }
        .validate()
        .err()
        .unwrap_or_default();
        for (field, value) in [
            ("/workingSetSize", self.working_set_size),
            ("/phaseLength", self.phase_length),
            ("/hotAccessPercentage", self.hot_access_percentage),
        ] {
            let code = if value > MAX_SAFE_INTEGER {
                Some(Code::ExceedsMaxSafeInteger)
            } else if field != "/hotAccessPercentage" && value == 0 {
                Some(Code::MustBePositive)
            } else if field == "/workingSetSize" && value > self.page_count {
                Some(Code::InvalidWorkingSetSize)
            } else if field == "/hotAccessPercentage" && value > 100 {
                Some(Code::InvalidPercentage)
            } else {
                None
            };
            if let Some(code) = code {
                pattern_issue(&mut errors, field.into(), code);
            }
        }
        if errors.is_empty() {
            Ok(())
        } else {
            Err(errors)
        }
    }
}
/// Uses the existing ChaCha8 seed expansion and unbiased inclusive sampler.
/// Each nonempty phase first draws a start in [0, page_count - working_set_size].
/// Each reference then draws branch [0,99], then a page from the working set if
/// branch < percentage, otherwise [0,page_count-1]. Even singleton ranges consume
/// a draw; rejected draws retry immediately. Phase starts may repeat, and the last
/// phase may be partial. Empty output consumes no draws. No universe/set arrays
/// are allocated. This synthetic workload implies no replacement-policy ranking.
pub fn generate_memory_locality(
    config: &MemoryLocalityConfig,
) -> Result<GeneratedMemoryLocality, MemoryGenerationError> {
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
    let mut start = 0;
    for index in 0..count {
        let index = u64::try_from(index).map_err(|_| MemoryGenerationError::AllocationFailed {})?;
        if index % config.phase_length == 0 {
            start = sample_inclusive(&mut next, 0, config.page_count - config.working_set_size);
        }
        references.push(locality_page(config, start, &mut next));
    }
    Ok(GeneratedMemoryLocality {
        config: config.clone(),
        pattern: MemoryLocalityPattern::LocalityHeavy,
        generator_version: MEMORY_LOCALITY_VERSION.into(),
        references,
    })
}
fn locality_page(config: &MemoryLocalityConfig, start: u64, next: &mut impl FnMut() -> u64) -> u64 {
    let branch = sample_inclusive(&mut *next, 0, 99);
    if branch < config.hot_access_percentage {
        // Validated start <= page_count - size, so the sum remains JavaScript-safe.
        start + sample_inclusive(next, 0, config.working_set_size - 1)
    } else {
        sample_inclusive(next, 0, config.page_count - 1)
    }
}
#[cfg(test)]
mod locality_tests {
    use super::*;
    #[test]
    fn all_hot_draws_stay_in_selected_set() {
        let config = MemoryLocalityConfig {
            seed: 0,
            reference_count: 20,
            page_count: 100,
            working_set_size: 7,
            phase_length: 3,
            hot_access_percentage: 100,
        };
        let mut next = seeded_draws(0);
        for start in [0, 23, 93] {
            for _ in 0..100 {
                assert!((start..start + 7).contains(&locality_page(&config, start, &mut next)));
            }
        }
    }
}
