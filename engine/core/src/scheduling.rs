//! CPU workload inputs, serialized with camelCase fields and a `type`-tagged policy.
//!
//! Deserialization rejects unknown fields and policies, but does not perform semantic
//! validation. Call [`CpuWorkload::validate`] before using a workload. All times are
//! integer simulated ticks, independent of wall-clock time and browser APIs.

use std::collections::HashSet;

use serde::{Deserialize, Serialize};

/// Largest JavaScript safe integer (2^53 - 1).
pub const MAX_SAFE_INTEGER: u64 = (1_u64 << 53) - 1;

/// One process, retaining its identifier exactly as supplied.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProcessInput {
    /// Nonblank identifier, unique by exact string equality within the workload.
    pub id: String,
    /// Nonnegative arrival time in simulated ticks, at most [`MAX_SAFE_INTEGER`].
    pub arrival_time: u64,
    /// Positive CPU burst duration in simulated ticks, at most [`MAX_SAFE_INTEGER`].
    pub cpu_burst: u64,
}

/// Scheduling policy and only the options applicable to that policy.
///
/// Serialized as an object such as `{"type":"roundRobin","timeQuantum":4}`.
/// Empty struct variants also reject unknown fields. SJF is non-preemptive;
/// SRTF denotes shortest remaining time first. This type defines inputs only.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[cfg_attr(feature = "typescript", ts(rename = "SchedulingAlgorithm"))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum Algorithm {
    /// First come, first served, with no policy-specific options.
    Fcfs {},
    /// Non-preemptive shortest job first, with no policy-specific options.
    Sjf {},
    /// Shortest remaining time first, with no policy-specific options.
    Srtf {},
    /// Round Robin with a positive quantum in simulated ticks.
    RoundRobin {
        /// Positive ticks per quantum, at most [`MAX_SAFE_INTEGER`].
        time_quantum: u64,
    },
    /// Multilevel feedback queue configuration, without execution semantics.
    Mlfq {
        /// Nonempty positive tick quantums, ordered highest to lowest priority.
        /// Each must be at most [`MAX_SAFE_INTEGER`].
        time_quantums: Vec<u64>,
        /// Positive ticks between boosts, at most [`MAX_SAFE_INTEGER`].
        /// `None` disables boosts and serializes as `null`; omission also means `None`.
        #[cfg_attr(feature = "typescript", ts(optional = nullable))]
        priority_boost_interval: Option<u64>,
    },
}

/// A CPU workload. An empty process list is valid and input order is preserved.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CpuWorkload {
    /// Processes in input order, retained for future deterministic tie-breaking.
    pub processes: Vec<ProcessInput>,
    /// Policy and its associated options.
    pub algorithm: Algorithm,
    /// Nonnegative context-switch overhead in ticks, at most [`MAX_SAFE_INTEGER`].
    pub context_switch_overhead: u64,
}

/// A semantic validation issue addressed by an RFC 6901 JSON Pointer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[cfg_attr(feature = "typescript", ts(rename = "SchedulingValidationError"))]
pub struct ValidationError {
    /// Serialized field path; `/processes` identifies the total CPU burst constraint.
    pub field: String,
    /// Machine-readable reason, with a human-readable [`ValidationCode::message`].
    pub code: ValidationCode,
}

/// Reasons a workload is semantically invalid.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[cfg_attr(feature = "typescript", ts(rename = "SchedulingValidationCode"))]
pub enum ValidationCode {
    /// Identifier is empty or contains only Unicode whitespace.
    BlankIdentifier,
    /// An earlier process has the exact same identifier.
    DuplicateIdentifier,
    /// A duration or interval is zero.
    MustBePositive,
    /// A time input exceeds the JavaScript safe-integer range.
    ExceedsMaxSafeInteger,
    /// MLFQ has no queue-level quantums.
    EmptyTimeQuantums,
    /// Total CPU burst duration exceeds the JavaScript safe-integer range.
    TotalBurstExceedsMaxSafeInteger,
}

impl ValidationCode {
    /// A stable explanation of the violated constraint.
    pub const fn message(self) -> &'static str {
        match self {
            Self::BlankIdentifier => "Process identifier must not be empty or whitespace-only.",
            Self::DuplicateIdentifier => "Process identifier must be unique within the workload.",
            Self::MustBePositive => "Duration must be greater than zero simulated ticks.",
            Self::ExceedsMaxSafeInteger => "Time must not exceed 9007199254740991 simulated ticks.",
            Self::EmptyTimeQuantums => "MLFQ must specify at least one per-level time quantum.",
            Self::TotalBurstExceedsMaxSafeInteger => {
                "Total CPU burst duration must not exceed 9007199254740991 simulated ticks."
            }
        }
    }
}

fn check_time(errors: &mut Vec<ValidationError>, field: String, value: u64, positive: bool) {
    let code = if positive && value == 0 {
        Some(ValidationCode::MustBePositive)
    } else if value > MAX_SAFE_INTEGER {
        Some(ValidationCode::ExceedsMaxSafeInteger)
    } else {
        None
    };
    if let Some(code) = code {
        errors.push(ValidationError { field, code });
    }
}

impl CpuWorkload {
    /// Collects all semantic issues without modifying input values or order.
    ///
    /// Errors follow process input order: blank ID, duplicate ID, arrival, burst;
    /// then the total burst constraint, context-switch overhead, and policy options.
    /// MLFQ checks list emptiness, each quantum in priority order, then boost interval.
    /// Duplicate errors refer to each occurrence after the first, including blank IDs.
    /// Burst totals use checked addition even when individual bursts are invalid.
    /// This input validation does not replace future runtime overflow checks.
    pub fn validate(&self) -> Result<(), Vec<ValidationError>> {
        let mut errors = Vec::new();
        let mut ids = HashSet::new();
        let mut total = Some(0_u64);

        for (index, process) in self.processes.iter().enumerate() {
            let field = format!("/processes/{index}/id");
            if process.id.trim().is_empty() {
                errors.push(ValidationError {
                    field: field.clone(),
                    code: ValidationCode::BlankIdentifier,
                });
            }
            if !ids.insert(process.id.as_str()) {
                errors.push(ValidationError {
                    field,
                    code: ValidationCode::DuplicateIdentifier,
                });
            }
            check_time(
                &mut errors,
                format!("/processes/{index}/arrivalTime"),
                process.arrival_time,
                false,
            );
            check_time(
                &mut errors,
                format!("/processes/{index}/cpuBurst"),
                process.cpu_burst,
                true,
            );
            total = total.and_then(|sum| sum.checked_add(process.cpu_burst));
        }

        if total.is_none_or(|sum| sum > MAX_SAFE_INTEGER) {
            errors.push(ValidationError {
                field: "/processes".into(),
                code: ValidationCode::TotalBurstExceedsMaxSafeInteger,
            });
        }
        check_time(
            &mut errors,
            "/contextSwitchOverhead".into(),
            self.context_switch_overhead,
            false,
        );
        match &self.algorithm {
            Algorithm::Fcfs {} | Algorithm::Sjf {} | Algorithm::Srtf {} => {}
            Algorithm::RoundRobin { time_quantum } => check_time(
                &mut errors,
                "/algorithm/timeQuantum".into(),
                *time_quantum,
                true,
            ),
            Algorithm::Mlfq {
                time_quantums,
                priority_boost_interval,
            } => {
                if time_quantums.is_empty() {
                    errors.push(ValidationError {
                        field: "/algorithm/timeQuantums".into(),
                        code: ValidationCode::EmptyTimeQuantums,
                    });
                }
                for (index, quantum) in time_quantums.iter().enumerate() {
                    check_time(
                        &mut errors,
                        format!("/algorithm/timeQuantums/{index}"),
                        *quantum,
                        true,
                    );
                }
                if let Some(interval) = priority_boost_interval {
                    check_time(
                        &mut errors,
                        "/algorithm/priorityBoostInterval".into(),
                        *interval,
                        true,
                    );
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
