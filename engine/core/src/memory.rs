//! Page replacement inputs with camelCase fields and a `type`-tagged algorithm.
//!
//! Deserialization rejects unknown fields, unknown policies, and values that are
//! not unsigned integers. Call [`MemoryWorkload::validate`] afterward for semantic
//! validation. No replacement behavior or allocation budget is defined here.

use serde::{Deserialize, Serialize};

pub use crate::scheduling::MAX_SAFE_INTEGER;

/// Page replacement policy, serialized as an object such as `{"type":"fifo"}`.
/// All variants reject additional fields and carry no policy-specific options.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[cfg_attr(feature = "typescript", ts(rename = "MemoryAlgorithm"))]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
pub enum Algorithm {
    /// First in, first out.
    Fifo {},
    /// Least recently used.
    Lru {},
    /// Optimal page replacement.
    Optimal {},
    /// Clock page replacement.
    Clock {},
}

/// Inputs to a future page replacement simulation, with reference order preserved.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MemoryWorkload {
    /// Replacement policy and its tagged serialization representation.
    pub algorithm: Algorithm,
    /// Positive number of frames, at most [`MAX_SAFE_INTEGER`].
    /// May exceed the number of references or distinct pages. Validation does not
    /// allocate these frames; execution resource limits will be defined separately.
    pub frame_count: u64,
    /// Ordered page identifiers, each between zero and [`MAX_SAFE_INTEGER`], inclusive.
    /// Empty lists and repeated identifiers are valid; no sorting or deduplication occurs.
    pub references: Vec<u64>,
}

/// A semantic validation issue, following the CPU input error structure.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[cfg_attr(feature = "typescript", ts(rename = "MemoryValidationError"))]
pub struct ValidationError {
    /// RFC 6901 JSON Pointer to the serialized field, including a reference index.
    pub field: String,
    /// Machine-readable reason, with a human-readable [`ValidationCode::message`].
    pub code: ValidationCode,
}

/// Reasons page replacement inputs are semantically invalid.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[cfg_attr(feature = "typescript", ts(rename = "MemoryValidationCode"))]
pub enum ValidationCode {
    /// Frame count is zero.
    MustBePositive,
    /// A frame count or page identifier exceeds JavaScript's safe-integer range.
    ExceedsMaxSafeInteger,
}

impl ValidationCode {
    /// A stable explanation of the violated constraint.
    pub const fn message(self) -> &'static str {
        match self {
            Self::MustBePositive => "Frame count must be greater than zero.",
            Self::ExceedsMaxSafeInteger => "Value must not exceed 9007199254740991.",
        }
    }
}

impl MemoryWorkload {
    /// Collects all semantic issues without modifying inputs or allocating frames.
    ///
    /// Errors are ordered by frame count first, then references in input order,
    /// using paths such as `/frameCount` and `/references/2`. Empty reference lists
    /// are valid for every policy. Only the safe-integer range and positive frame
    /// count are checked; this does not establish future allocation/resource limits.
    pub fn validate(&self) -> Result<(), Vec<ValidationError>> {
        let mut errors = Vec::new();
        let frame_code = if self.frame_count == 0 {
            Some(ValidationCode::MustBePositive)
        } else if self.frame_count > MAX_SAFE_INTEGER {
            Some(ValidationCode::ExceedsMaxSafeInteger)
        } else {
            None
        };
        if let Some(code) = frame_code {
            errors.push(ValidationError {
                field: "/frameCount".into(),
                code,
            });
        }
        for (index, page) in self.references.iter().enumerate() {
            if *page > MAX_SAFE_INTEGER {
                errors.push(ValidationError {
                    field: format!("/references/{index}"),
                    code: ValidationCode::ExceedsMaxSafeInteger,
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
