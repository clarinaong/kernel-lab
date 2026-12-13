//! CPU workload inputs and deterministic FCFS/SJF/SRTF/Round Robin/MLFQ execution, serialized with camelCase fields and a `type`-tagged policy.
//!
//! Deserialization rejects unknown fields and policies, but does not perform semantic
//! validation. Call [`CpuWorkload::validate`] before using a workload. All times are
//! integer simulated ticks, independent of wall-clock time and browser APIs.

use crate::session::{ExecutionPhase, ExecutionSession, Work};
use std::cmp::Reverse;
use std::collections::{BinaryHeap, HashSet, VecDeque};
use std::iter::Peekable;
use std::ops::Bound;
use std::slice::Iter;

use serde::{Deserialize, Serialize};

mod inspection;
pub use inspection::{
    CpuInspection, CpuProcessState, CpuProcessStatus, CpuQueueChange, CpuState, CpuStateChange,
    CpuStatus,
};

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
    /// Multilevel feedback queues with optional periodic priority boosts.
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
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[cfg_attr(feature = "typescript", ts(rename = "SchedulingValidationError"))]
pub struct ValidationError {
    /// Serialized field path; `/processes` identifies the total CPU burst constraint.
    pub field: String,
    /// Machine-readable reason, with a human-readable [`ValidationCode::message`].
    pub code: ValidationCode,
}

/// Reasons a workload is semantically invalid.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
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

// Shared process validation for supplied and generated CPU inputs.
pub(crate) fn validate_processes(processes: &[ProcessInput]) -> Vec<ValidationError> {
    let work = Work::new(0, None);
    crate::session::finish(
        work.clone(),
        validate_processes_cooperative(processes, &work),
    )
    .expect("unlimited validation")
}
async fn validate_processes_cooperative(
    processes: &[ProcessInput],
    work: &Work,
) -> Result<Vec<ValidationError>, ExecutionError> {
    let mut errors = Vec::new();
    let mut ids = HashSet::new();
    let mut total = Some(0_u64);

    for (index, process) in processes.iter().enumerate() {
        work.unit()
            .await
            .map_err(|_| ExecutionError::ExecutionLimitExceeded {})?;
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
    Ok(errors)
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
        let work = Work::new(0, None);
        let errors = crate::session::finish(work.clone(), self.validate_cooperative(&work))
            .expect("unlimited validation");
        if errors.is_empty() {
            Ok(())
        } else {
            Err(errors)
        }
    }
    async fn validate_cooperative(
        &self,
        work: &Work,
    ) -> Result<Vec<ValidationError>, ExecutionError> {
        let mut errors = validate_processes_cooperative(&self.processes, work).await?;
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
                    work.unit()
                        .await
                        .map_err(|_| ExecutionError::ExecutionLimitExceeded {})?;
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
        Ok(errors)
    }
}

/// A process lifecycle event. Times are integer simulated ticks.
///
/// At equal timestamps, completion precedes arrivals (in input order), then dispatch.
/// If arrivals cause SRTF preemption, all arrivals precede preemption, then dispatch.
/// At Round Robin slice boundaries, completion precedes arrivals, then (if unfinished)
/// quantum expiration and requeueing, then dispatch. Completion never emits expiration.
/// Positive switching follows completion/expiration/preemption. Switch-end precedes
/// arrivals at that exact timestamp, then dispatch; earlier arrivals keep their times.
/// MLFQ emits queue-dispatch metadata after dispatch, and queue-level changes after
/// quantum expiration. Higher-priority arrivals precede priority-preemption events.
/// At a boost boundary: completion, arrivals, expiration/demotion, then boost, then
/// any preemption/switch/dispatch. A boost records one reset rather than individual
/// queue-level changes. Final completion never triggers further boosts.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum CpuEvent {
    /// A process enters the ready queue at its supplied arrival time.
    Arrival { process_id: String, time: u64 },
    /// A ready process starts or resumes CPU execution.
    Dispatch { process_id: String, time: u64 },
    /// A process finishes its entire CPU burst.
    Completion { process_id: String, time: u64 },
    /// SRTF suspends this process after arrivals reveal a strictly shorter ready job.
    Preemption {
        process_id: String,
        time: u64,
        remaining_time: u64,
    },
    /// An unfinished process exhausts its Round Robin slice or MLFQ level budget.
    QuantumExpiration {
        process_id: String,
        time: u64,
        remaining_time: u64,
    },
    /// MLFQ dispatch metadata, including the unused level budget before execution starts.
    QueueDispatch {
        process_id: String,
        time: u64,
        queue_level: u64,
        remaining_budget: u64,
    },
    /// MLFQ demotion after expiration; the new queue's full budget is recorded.
    QueueLevelChange {
        process_id: String,
        time: u64,
        from_queue: u64,
        to_queue: u64,
        remaining_budget: u64,
    },
    /// MLFQ reschedules after a higher-priority arrival or a boost.
    /// Arrival preemption preserves budget; boost preemption reports its fresh budget.
    /// Distinct from SRTF's existing `preemption` event.
    PriorityPreemption {
        process_id: String,
        time: u64,
        remaining_time: u64,
        queue_level: u64,
        remaining_budget: u64,
    },
    /// All listed arrived, unfinished processes reset to queue zero in this exact order.
    /// Each receives `remaining_budget` ticks; the running process, if any, is last.
    PriorityBoost {
        time: u64,
        queue_order: Vec<String>,
        remaining_budget: u64,
    },
    /// Positive overhead starts after this outgoing process; the incoming job is not reserved.
    ContextSwitchStart { from_process_id: String, time: u64 },
    /// Positive overhead ends before same-time arrivals and incoming-process selection.
    ContextSwitchEnd { time: u64 },
}

/// A nonempty half-open CPU interval `[start, end)`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum CpuInterval {
    /// The named process exclusively occupies the single CPU.
    Execution {
        process_id: String,
        start: u64,
        end: u64,
    },
    /// No process is ready; the CPU remains idle until the next arrival.
    Idle { start: u64, end: u64 },
    /// Switching occupies the CPU without executing a burst; this is not idle time.
    ContextSwitch { start: u64, end: u64 },
}

/// Per-process metrics for CPU-only scheduling, in integer simulated ticks.
/// Waiting and response include switching experienced after arrival.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProcessMetrics {
    /// Process identifier, preserved exactly as supplied.
    pub process_id: String,
    /// Timestamp when the process finishes its final CPU burst.
    pub completion_time: u64,
    /// Completion time minus arrival time.
    pub turnaround_time: u64,
    /// Turnaround time minus total CPU burst duration.
    /// This formula applies to the current CPU-only workload, not future I/O workloads.
    pub waiting_time: u64,
    /// First dispatch time minus arrival time.
    pub response_time: u64,
}

/// Latency statistics in simulated ticks across completed processes.
/// Empty distributions serialize all three fields as `null`.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LatencyMetrics {
    /// Arithmetic mean, using a checked wide integer sum before floating-point division.
    pub mean: Option<f64>,
    /// Nearest-rank 50th percentile: ascending sample at one-based rank ceil(50 * count / 100).
    pub p50: Option<u64>,
    /// Nearest-rank 95th percentile: ascending sample at one-based rank ceil(95 * count / 100).
    pub p95: Option<u64>,
}

/// CPU statistics over time zero through final completion, including all idle time.
/// Counts, durations, utilization, and throughput are zero for an empty workload;
/// its latency distributions contain `null` means and percentiles.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AggregateMetrics {
    /// Number of completed processes.
    pub completed_processes: u64,
    /// Final completion timestamp in simulated ticks, or zero when empty.
    pub total_duration: u64,
    /// Sum of executed CPU bursts in simulated ticks.
    pub busy_time: u64,
    /// Ticks with no ready/running process or switch: duration minus busy and switch time.
    pub idle_time: u64,
    /// Total ticks spent switching, excluding useful CPU work and idle time.
    pub context_switch_time: u64,
    /// Direct changes between distinct processes, including switches with zero overhead.
    /// Initial dispatch, dispatch after idle, same-process slices, and final completion do not count.
    pub context_switch_count: u64,
    /// Busy time divided by total duration, as a fraction in [0, 1]; zero when empty.
    pub cpu_utilization: f64,
    /// Completed processes per simulated tick; zero when empty. No seconds conversion.
    pub throughput: f64,
    /// Waiting-time mean and nearest-rank percentiles in simulated ticks.
    pub waiting: LatencyMetrics,
    /// Turnaround-time mean and nearest-rank percentiles in simulated ticks.
    pub turnaround: LatencyMetrics,
    /// Response-time mean and nearest-rank percentiles in simulated ticks.
    pub response: LatencyMetrics,
}

/// A completed run, with chronological events and contiguous CPU intervals from zero.
/// An empty workload has no events, intervals, or per-process metrics, zero final time,
/// and zero aggregates with null latency statistics.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CpuRun {
    pub events: Vec<CpuEvent>,
    pub intervals: Vec<CpuInterval>,
    pub final_time: u64,
    /// One metrics record per process, in original workload input order.
    pub metrics: Vec<ProcessMetrics>,
    /// Aggregate CPU and latency statistics over the entire observation window.
    pub aggregates: AggregateMetrics,
}

/// History retained by CPU execution; metrics are identical in both modes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum CpuOutputMode {
    /// Retain all lifecycle events and execution/idle intervals.
    Trace,
    /// Retain final time and metrics only; collect no history.
    Summary,
}

/// Execution options, separate from workload and scheduling policy configuration.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CpuExecutionOptions {
    pub output_mode: CpuOutputMode,
}

/// Collected chronological events and half-open execution/idle intervals.
/// Empty workloads have empty event/interval arrays and an initial inspection state.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CpuTrace {
    pub events: Vec<CpuEvent>,
    pub intervals: Vec<CpuInterval>,
    /// None for older traces; new trace executions include authoritative inspection changes.
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub inspection: Option<CpuInspection>,
}

/// Completed CPU execution with explicitly optional history.
/// Summary mode serializes `trace` as `null`, even for an empty workload.
/// Both modes retain metrics in original input order and identical aggregates.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CpuExecutionResult {
    pub trace: Option<CpuTrace>,
    pub final_time: u64,
    pub metrics: Vec<ProcessMetrics>,
    pub aggregates: AggregateMetrics,
}

/// Resource limits independent of scheduling policy and simulated time.
/// Steps count dispatch loops, running boundaries, arrival admissions, and boost
/// queue visits/resets (also in summary mode), plus trace inspection queue enumeration.
/// Records count events, intervals, boost queue identifiers, and inspection state/queue entries.
#[derive(Debug, Clone, Copy)]
pub struct CpuExecutionLimits {
    pub scheduling_steps: u64,
    pub trace_records: usize,
}

// Build history only inside the collection gate, including identifier clones.
struct TraceCollector {
    work: Work,
    history: Option<CpuTrace>,
    limits: Option<CpuExecutionLimits>,
    #[cfg(test)]
    collections: usize,
}

impl TraceCollector {
    fn new(mode: CpuOutputMode) -> Self {
        Self {
            work: Work::new(0, None),
            limits: None,
            history: match mode {
                CpuOutputMode::Trace => Some(CpuTrace::default()),
                CpuOutputMode::Summary => None,
            },
            #[cfg(test)]
            collections: 0,
        }
    }

    async fn step(&mut self) -> Result<(), ExecutionError> {
        self.work
            .unit()
            .await
            .map_err(|_| ExecutionError::ExecutionLimitExceeded {})?;
        if let Some(limits) = &mut self.limits {
            limits.scheduling_steps = limits
                .scheduling_steps
                .checked_sub(1)
                .ok_or(ExecutionError::ExecutionLimitExceeded {})?;
        }
        Ok(())
    }

    fn collect(&mut self, build: impl FnOnce(&mut CpuTrace)) -> Result<(), ExecutionError> {
        if let Some(history) = &mut self.history {
            #[cfg(test)]
            {
                self.collections += 1;
            }
            let before = history.events.len() + history.intervals.len();
            let event_start = history.events.len();
            build(history);
            if let Some(limits) = &mut self.limits {
                let added = history.events.len() + history.intervals.len() - before
                    + history.events[event_start..]
                        .iter()
                        .map(|event| match event {
                            CpuEvent::PriorityBoost { queue_order, .. } => queue_order.len(),
                            _ => 0,
                        })
                        .sum::<usize>();
                limits.trace_records = limits
                    .trace_records
                    .checked_sub(added)
                    .ok_or(ExecutionError::ExecutionLimitExceeded {})?;
            }
        }
        Ok(())
    }
}

/// Execution failures; validation always precedes execution support checks.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[cfg_attr(feature = "typescript", ts(rename = "SchedulingExecutionError"))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum ExecutionError {
    /// Resource budget exhausted; no partial simulation is returned.
    ExecutionLimitExceeded {},
    /// The workload failed the existing semantic validation rules.
    InvalidInput { errors: Vec<ValidationError> },
    /// The selected algorithm is unsupported by the execution entry point.
    UnsupportedAlgorithm { algorithm: Algorithm },
    /// Retained for serialization compatibility; MLFQ execution now supports boosts.
    UnsupportedPriorityBoost { priority_boost_interval: u64 },
    /// Retained for serialization compatibility; implemented policies now support overhead.
    UnsupportedContextSwitchOverhead { context_switch_overhead: u64 },
    /// Completing this burst would exceed the JavaScript safe-integer timestamp limit.
    TimestampOverflow {
        process_id: String,
        start: u64,
        cpu_burst: u64,
    },
    /// Completing a context switch would exceed the JavaScript safe-integer timestamp limit.
    ContextSwitchOverflow {
        start: u64,
        context_switch_overhead: u64,
    },
    /// Internal timestamps or executed duration are missing or inconsistent.
    InconsistentProcessState { process_id: String },
    /// Aggregate bookkeeping is inconsistent or a checked metric cannot be represented.
    InvalidAggregateState {},
    /// Internal trace-mode execution unexpectedly returned no collected history.
    MissingTrace {},
}

impl std::fmt::Display for ExecutionError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::ExecutionLimitExceeded {} => {
                f.write_str("CPU execution resource limit exceeded.")
            }
            Self::MissingTrace {} => f.write_str("Trace-mode execution returned no history."),
            Self::InvalidInput { .. } => f.write_str("Invalid CPU workload."),
            Self::UnsupportedAlgorithm { .. } => {
                f.write_str("The selected algorithm is unsupported by this execution entry point.")
            }
            Self::UnsupportedPriorityBoost { .. } => {
                f.write_str("MLFQ priority boosts are not supported yet.")
            }
            Self::UnsupportedContextSwitchOverhead { .. } => {
                f.write_str("Context-switch overhead must be zero.")
            }
            Self::ContextSwitchOverflow { .. } => {
                f.write_str("Context-switch timestamp exceeds the JavaScript maximum safe integer.")
            }
            Self::TimestampOverflow { .. } => {
                f.write_str("Execution timestamp exceeds the JavaScript maximum safe integer.")
            }
            Self::InvalidAggregateState {} => {
                f.write_str("Aggregate metrics are inconsistent or cannot be represented.")
            }
            Self::InconsistentProcessState { .. } => {
                f.write_str("Process timestamps or executed duration are missing or inconsistent.")
            }
        }
    }
}

impl std::error::Error for ExecutionError {}

#[derive(Clone, Copy, Default)]
struct ProcessTimestamps {
    first_dispatch: Option<u64>,
    completion: Option<u64>,
    executed_time: u64,
}

fn process_metrics(
    process: &ProcessInput,
    timestamps: ProcessTimestamps,
) -> Result<ProcessMetrics, ExecutionError> {
    let invalid = || ExecutionError::InconsistentProcessState {
        process_id: process.id.clone(),
    };
    let first_dispatch = timestamps.first_dispatch.ok_or_else(invalid)?;
    let completion_time = timestamps.completion.ok_or_else(invalid)?;
    if completion_time > MAX_SAFE_INTEGER
        || timestamps.executed_time != process.cpu_burst
        || completion_time
            .checked_sub(first_dispatch)
            .is_none_or(|elapsed| elapsed < process.cpu_burst)
    {
        return Err(invalid());
    }
    let turnaround_time = completion_time
        .checked_sub(process.arrival_time)
        .ok_or_else(invalid)?;
    let waiting_time = turnaround_time
        .checked_sub(process.cpu_burst)
        .ok_or_else(invalid)?;
    let response_time = first_dispatch
        .checked_sub(process.arrival_time)
        .ok_or_else(invalid)?;
    Ok(ProcessMetrics {
        process_id: process.id.clone(),
        completion_time,
        turnaround_time,
        waiting_time,
        response_time,
    })
}

async fn latency_metrics(
    mut samples: Vec<u64>,
    work: &Work,
) -> Result<LatencyMetrics, ExecutionError> {
    if samples.is_empty() {
        return Ok(LatencyMetrics::default());
    }
    let invalid = || ExecutionError::InvalidAggregateState {};
    let mut sum = 0_u128;
    let mut sorted = BinaryHeap::new();
    for &sample in &samples {
        work.unit()
            .await
            .map_err(|_| ExecutionError::ExecutionLimitExceeded {})?;
        if sample > MAX_SAFE_INTEGER {
            return Err(invalid());
        }
        sum = sum.checked_add(u128::from(sample)).ok_or_else(invalid)?;
        sorted.push(Reverse(sample));
    }
    let count = samples.len() as u128;
    let mean = sum as f64 / count as f64;
    if !mean.is_finite() {
        return Err(invalid());
    }
    samples.clear();
    while let Some(Reverse(sample)) = sorted.pop() {
        work.unit()
            .await
            .map_err(|_| ExecutionError::ExecutionLimitExceeded {})?;
        samples.push(sample);
    }
    let percentile = |percent: u128| -> Result<u64, ExecutionError> {
        let rank = count
            .checked_mul(percent)
            .ok_or_else(invalid)?
            .div_ceil(100);
        let index =
            usize::try_from(rank.checked_sub(1).ok_or_else(invalid)?).map_err(|_| invalid())?;
        samples.get(index).copied().ok_or_else(invalid)
    };
    Ok(LatencyMetrics {
        mean: Some(mean),
        p50: Some(percentile(50)?),
        p95: Some(percentile(95)?),
    })
}

async fn aggregate_metrics_cooperative(
    workload: &CpuWorkload,
    metrics: &[ProcessMetrics],
    total_duration: u64,
    context_switch_time: u64,
    context_switch_count: u64,
    work: &Work,
) -> Result<AggregateMetrics, ExecutionError> {
    let invalid = || ExecutionError::InvalidAggregateState {};
    let completed_processes = u64::try_from(metrics.len()).map_err(|_| invalid())?;
    if metrics.len() != workload.processes.len()
        || completed_processes > MAX_SAFE_INTEGER
        || total_duration > MAX_SAFE_INTEGER
        || context_switch_time > MAX_SAFE_INTEGER
        || context_switch_count > MAX_SAFE_INTEGER
        || (metrics.is_empty() != (total_duration == 0))
    {
        return Err(invalid());
    }
    let mut busy = 0_u128;
    for process in &workload.processes {
        work.unit()
            .await
            .map_err(|_| ExecutionError::ExecutionLimitExceeded {})?;
        busy = busy
            .checked_add(u128::from(process.cpu_burst))
            .ok_or_else(invalid)?;
    }
    let busy_time = u64::try_from(busy).map_err(|_| invalid())?;
    // Busy time is bounded by the safe-integer observation window.
    let idle_time = total_duration
        .checked_sub(busy_time)
        .and_then(|nonbusy| nonbusy.checked_sub(context_switch_time))
        .ok_or_else(invalid)?;
    let (cpu_utilization, throughput) = if total_duration == 0 {
        (0.0, 0.0)
    } else {
        (
            busy_time as f64 / total_duration as f64,
            completed_processes as f64 / total_duration as f64,
        )
    };
    if !cpu_utilization.is_finite() || !throughput.is_finite() {
        return Err(invalid());
    }
    Ok(AggregateMetrics {
        completed_processes,
        total_duration,
        busy_time,
        idle_time,
        context_switch_time,
        context_switch_count,
        cpu_utilization,
        throughput,
        waiting: latency_metrics(
            metrics.iter().map(|metric| metric.waiting_time).collect(),
            work,
        )
        .await?,
        turnaround: latency_metrics(
            metrics
                .iter()
                .map(|metric| metric.turnaround_time)
                .collect(),
            work,
        )
        .await?,
        response: latency_metrics(
            metrics.iter().map(|metric| metric.response_time).collect(),
            work,
        )
        .await?,
    })
}

struct BoostClock {
    interval: Option<u64>,
    next: Option<u64>,
}

impl BoostClock {
    fn new(interval: Option<u64>) -> Self {
        Self {
            interval,
            next: interval,
        }
    }

    fn due(&self, time: u64) -> bool {
        self.next == Some(time)
    }

    fn advance(&mut self) {
        self.next = self
            .next
            .zip(self.interval)
            .and_then(|(time, interval)| time.checked_add(interval))
            .filter(|&time| time <= MAX_SAFE_INTEGER);
    }

    // Skip ineffective idle ticks in O(1), retaining a tick exactly at the next arrival.
    fn skip_idle_to(&mut self, time: u64) {
        if self.next.is_some_and(|next| next < time)
            && let Some(interval) = self.interval
        {
            self.next = time
                .div_ceil(interval)
                .max(1)
                .checked_mul(interval)
                .filter(|&next| next <= MAX_SAFE_INTEGER);
        }
    }
}

// Policy controls ready-queue keys and preemption; execution bookkeeping stays shared.
#[derive(Clone, Copy)]
enum SelectionPolicy<'a> {
    Fcfs,
    Sjf,
    Srtf,
    RoundRobin { time_quantum: u64 },
    Mlfq { time_quantums: &'a [u64] },
}

impl SelectionPolicy<'_> {
    fn ready_key(
        self,
        process: &ProcessInput,
        index: usize,
        remaining_time: u64,
    ) -> Reverse<(u64, u64, usize)> {
        let priority = match self {
            Self::Fcfs | Self::RoundRobin { .. } | Self::Mlfq { .. } => 0,
            Self::Sjf => process.cpu_burst,
            Self::Srtf => remaining_time,
        };
        Reverse((priority, process.arrival_time, index))
    }

    fn should_preempt(self, index: usize, remaining_time: u64, ready: &ReadyQueue) -> bool {
        match self {
            Self::Srtf => ready
                .shortest_remaining()
                .is_some_and(|shortest| shortest < remaining_time),
            Self::Mlfq { .. } => ready.has_higher_priority(index),
            _ => false,
        }
    }

    fn slice_duration(self, remaining_time: u64) -> u64 {
        match self {
            Self::RoundRobin { time_quantum } => time_quantum.min(remaining_time),
            _ => remaining_time,
        }
    }
}

// Round Robin uses one FIFO, MLFQ uses per-level FIFOs, and other policies use priority keys.
enum ReadyQueue {
    Priority(BinaryHeap<Reverse<(u64, u64, usize)>>),
    Fifo(VecDeque<usize>),
    Mlfq {
        queues: Vec<VecDeque<usize>>,
        levels: Vec<usize>,
        budgets: Vec<u64>,
    },
}

impl ReadyQueue {
    async fn new(
        policy: SelectionPolicy<'_>,
        process_count: usize,
        work: &Work,
    ) -> Result<Self, ExecutionError> {
        Ok(match policy {
            SelectionPolicy::RoundRobin { .. } => Self::Fifo(VecDeque::new()),
            SelectionPolicy::Mlfq { time_quantums } => {
                let mut queues = Vec::new();
                for _ in time_quantums {
                    work.unit()
                        .await
                        .map_err(|_| ExecutionError::ExecutionLimitExceeded {})?;
                    queues.push(VecDeque::new());
                }
                let mut levels = Vec::new();
                let mut budgets = Vec::new();
                for _ in 0..process_count {
                    work.unit()
                        .await
                        .map_err(|_| ExecutionError::ExecutionLimitExceeded {})?;
                    levels.push(0);
                    budgets.push(time_quantums[0]);
                }
                Self::Mlfq {
                    queues,
                    levels,
                    budgets,
                }
            }
            _ => Self::Priority(BinaryHeap::new()),
        })
    }

    fn push(
        &mut self,
        policy: SelectionPolicy<'_>,
        process: &ProcessInput,
        index: usize,
        remaining_time: u64,
    ) {
        match self {
            Self::Priority(queue) => queue.push(policy.ready_key(process, index, remaining_time)),
            Self::Fifo(queue) => queue.push_back(index),
            Self::Mlfq { queues, levels, .. } => queues[levels[index]].push_back(index),
        }
    }

    fn peek(&self) -> Option<usize> {
        match self {
            Self::Priority(queue) => queue.peek().map(|Reverse((_, _, index))| *index),
            Self::Fifo(queue) => queue.front().copied(),
            Self::Mlfq { queues, .. } => queues.iter().find_map(|queue| queue.front().copied()),
        }
    }

    fn pop(&mut self) -> Option<usize> {
        match self {
            Self::Priority(queue) => queue.pop().map(|Reverse((_, _, index))| index),
            Self::Fifo(queue) => queue.pop_front(),
            Self::Mlfq { queues, .. } => queues.iter_mut().find_map(VecDeque::pop_front),
        }
    }

    fn is_empty(&self) -> bool {
        match self {
            Self::Priority(queue) => queue.is_empty(),
            Self::Fifo(queue) => queue.is_empty(),
            Self::Mlfq { queues, .. } => queues.iter().all(VecDeque::is_empty),
        }
    }

    fn shortest_remaining(&self) -> Option<u64> {
        match self {
            Self::Priority(queue) => queue.peek().map(|Reverse((shortest, _, _))| *shortest),
            Self::Fifo(_) | Self::Mlfq { .. } => None,
        }
    }

    fn queue_state(&self, index: usize) -> Option<(u64, u64)> {
        match self {
            Self::Mlfq {
                levels, budgets, ..
            } => Some((levels[index] as u64, budgets[index])),
            _ => None,
        }
    }

    fn has_higher_priority(&self, index: usize) -> bool {
        match self {
            Self::Mlfq { queues, levels, .. } => queues[..levels[index]]
                .iter()
                .any(|queue| !queue.is_empty()),
            _ => false,
        }
    }

    fn slice_duration(
        &self,
        policy: SelectionPolicy<'_>,
        index: usize,
        remaining_time: u64,
    ) -> u64 {
        match self {
            Self::Mlfq { budgets, .. } => budgets[index].min(remaining_time),
            _ => policy.slice_duration(remaining_time),
        }
    }

    fn consume_budget(&mut self, index: usize, elapsed: u64) -> Option<()> {
        if let Self::Mlfq { budgets, .. } = self {
            budgets[index] = budgets[index].checked_sub(elapsed)?;
        }
        Some(())
    }

    fn renew_budget(
        &mut self,
        policy: SelectionPolicy<'_>,
        index: usize,
    ) -> Option<(u64, u64, u64)> {
        if let (
            Self::Mlfq {
                levels, budgets, ..
            },
            SelectionPolicy::Mlfq { time_quantums },
        ) = (self, policy)
        {
            let from = levels[index];
            let to = from
                .checked_add(1)
                .filter(|&level| level < time_quantums.len())
                .unwrap_or(from);
            levels[index] = to;
            budgets[index] = time_quantums[to];
            Some((from as u64, to as u64, budgets[index]))
        } else {
            None
        }
    }

    fn push_preempted(
        &mut self,
        policy: SelectionPolicy<'_>,
        process: &ProcessInput,
        index: usize,
        remaining_time: u64,
    ) {
        if let Self::Mlfq { queues, levels, .. } = self {
            queues[levels[index]].push_front(index);
        } else {
            self.push(policy, process, index, remaining_time);
        }
    }

    async fn boost(
        &mut self,
        policy: SelectionPolicy<'_>,
        running: Option<usize>,
        workload: &CpuWorkload,
        trace: &mut TraceCollector,
        time: u64,
    ) -> Result<(), ExecutionError> {
        trace.step().await?;
        if let (
            Self::Mlfq {
                queues,
                levels,
                budgets,
            },
            SelectionPolicy::Mlfq { time_quantums },
        ) = (self, policy)
        {
            let mut boosted = VecDeque::new();
            for queue in queues.iter_mut() {
                trace.step().await?;
                while let Some(index) = queue.pop_front() {
                    trace
                        .work
                        .unit()
                        .await
                        .map_err(|_| ExecutionError::ExecutionLimitExceeded {})?;
                    boosted.push_back(index);
                }
            }
            if let Some(index) = running {
                boosted.push_back(index);
            }
            let remaining_budget = time_quantums[0];
            for &index in &boosted {
                trace.step().await?;
                levels[index] = 0;
                budgets[index] = remaining_budget;
            }
            let mut queue_order = Vec::new();
            if trace.history.is_some() {
                for &index in &boosted {
                    trace
                        .work
                        .unit()
                        .await
                        .map_err(|_| ExecutionError::ExecutionLimitExceeded {})?;
                    queue_order.push(workload.processes[index].id.clone());
                }
            }
            trace.collect(|history| {
                history.events.push(CpuEvent::PriorityBoost {
                    time,
                    queue_order,
                    remaining_budget,
                })
            })?;
            queues[0] = boosted;
        }
        Ok(())
    }
}

// A single arrival admission path preserves ordering during execution and switching.
async fn admit_arrivals(
    workload: &CpuWorkload,
    arrivals: &mut Peekable<Iter<'_, usize>>,
    remaining: &[u64],
    ready: &mut ReadyQueue,
    policy: SelectionPolicy<'_>,
    trace: &mut TraceCollector,
    cutoff: Bound<u64>,
) -> Result<(), ExecutionError> {
    while let Some(&&next) = arrivals.peek() {
        let arriving = &workload.processes[next];
        let arrived = match cutoff {
            Bound::Included(time) => arriving.arrival_time <= time,
            Bound::Excluded(time) => arriving.arrival_time < time,
            Bound::Unbounded => true,
        };
        if !arrived {
            break;
        }
        trace.step().await?;
        trace.collect(|history| {
            history.events.push(CpuEvent::Arrival {
                process_id: arriving.id.clone(),
                time: arriving.arrival_time,
            })
        })?;
        ready.push(policy, arriving, next, remaining[next]);
        arrivals.next();
    }
    Ok(())
}

/// Executes a validated single-core, non-preemptive FCFS workload with configured overhead.
/// This compatibility wrapper always collects a full trace and retains its original result shape.
///
/// Time starts at zero. Processes run to completion in arrival order, breaking ties
/// by original input order, without modifying the workload. Idle time jumps to the
/// next arrival. Arrivals during a burst are recorded at their actual timestamps;
/// at equal times completion comes first, then arrivals in input order, then dispatch.
/// Intervals are half-open `[start, end)` and never empty. An empty workload ends at zero.
///
/// All input validation runs first, including future policy configuration checks.
/// Other policies are then rejected explicitly. Switch accounting matches [`execute_cpu`]. Timestamp
/// addition is checked against both integer overflow and [`MAX_SAFE_INTEGER`].
/// Metrics use dispatch and completion timestamps recorded during execution, without
/// replaying events, and are returned in original workload input order.
/// Aggregates use workload inputs and per-process metrics, without replaying events.
/// Sorting the schedule and latency samples takes O(n log n) time with O(n) storage;
/// execution never iterates over simulated ticks or repeatedly scans all processes.
pub fn execute_fcfs(workload: &CpuWorkload) -> Result<CpuRun, ExecutionError> {
    let result = execute_fcfs_with_options(
        workload,
        CpuExecutionOptions {
            output_mode: CpuOutputMode::Trace,
        },
    )?;
    let trace = result.trace.ok_or(ExecutionError::MissingTrace {})?;
    Ok(CpuRun {
        events: trace.events,
        intervals: trace.intervals,
        final_time: result.final_time,
        metrics: result.metrics,
        aggregates: result.aggregates,
    })
}

/// Executes FCFS using the same schedule and metric calculations in both output modes.
///
/// Validation, unsupported-configuration errors, checked timestamps, and event ordering
/// are identical to [`execute_fcfs`]. Trace mode retains the full chronological history.
/// Summary mode never constructs history entries or clones identifiers for history;
/// it returns `trace: null` with final time, per-process metrics, and aggregates.
/// Per-process bookkeeping and sorted metric samples are retained in both modes.
pub fn execute_fcfs_with_options(
    workload: &CpuWorkload,
    options: CpuExecutionOptions,
) -> Result<CpuExecutionResult, ExecutionError> {
    execute_cpu_internal(
        workload,
        &mut TraceCollector::new(options.output_mode),
        true,
    )
}

/// Executes single-core FCFS, SJF, SRTF, Round Robin, or MLFQ with configured overhead.
///
/// SJF chooses the shortest burst among arrived, unfinished processes whenever the CPU
/// becomes available. Equal bursts are ordered by arrival time, then original input
/// order. A process runs to completion even if a shorter job arrives during its burst.
/// FCFS uses arrival time and input order. SRTF selects by remaining CPU duration,
/// breaking ties by arrival time, then input order. It reevaluates only on arrivals,
/// preempting only for strictly less remaining time; equal remaining time never preempts.
/// All arrivals at a timestamp precede the preemption decision, preemption event, and
/// replacement dispatch. Resumptions emit dispatch without resetting first-dispatch time.
/// Execution intervals split only at actual preemptions or completions, never merely
/// at arrivals. Round Robin instead records one interval per slice, dispatching the
/// front of a FIFO queue for min(quantum, remaining duration). Arrivals join the back
/// chronologically, with input-order ties, without interrupting a slice. At a slice
/// boundary, completion comes first if finished, then arrivals; an unfinished process
/// emits quantum expiration and joins the back before the next dispatch. An arrival
/// exactly at expiration therefore precedes the expired process in the queue.
/// Completion at the boundary suppresses expiration. A lone unfinished process is
/// dispatched again immediately, with first-dispatch time preserved. Slice duration
/// is bounded before checked timestamp addition. No policy mutates caller inputs.
///
/// All policies share validation, checked timestamps, per-process and aggregate metrics,
/// and the trace/summary collection gate. An empty ready queue jumps to the next arrival.
/// At equal timestamps, completion precedes arrivals in input order, then dispatch;
/// arrivals during a burst retain their actual timestamps. Summary collects no history.
/// Time starts at zero; empty workloads finish at zero. Intervals are half-open.
/// Metrics retain original input order. For FCFS and SJF, waiting equals response;
/// for SRTF and Round Robin, waiting also includes time spent ready between CPU segments.
/// A direct change between distinct processes counts one context switch, even with
/// zero overhead. Initial dispatch, dispatch after genuine idle, consecutive slices of
/// the same process, and final completion incur no switch. A completion with a same-time
/// arrival does not create idle time. Positive overhead emits start/end events and a
/// distinct switch interval; no burst or quantum is consumed while switching.
/// Arrivals join the ready queue during overhead. The incoming job is selected only
/// after switch-end and arrivals at that timestamp, without reserving it beforehand
/// or charging again if a preferred arrival changes the selection. SRTF requeues its
/// outgoing job before switching. Round Robin's quantum starts at actual dispatch.
/// Waiting and response include overhead after arrival. Duration equals useful busy
/// time plus idle time plus switch time; utilization and throughput use that duration.
/// MLFQ new arrivals enter the back of queue zero (highest
/// priority); dispatch selects the front of the highest nonempty FIFO queue. Each
/// level has a CPU-time budget. Exhaustion admits same-time arrivals first, emits
/// quantum expiration, then demotes to the next queue with a fresh budget. At the
/// lowest level it rotates to the back and renews that level's budget. Completion
/// takes precedence. Lone processes still exhaust budgets and demote; one queue
/// behaves like Round Robin. Same-priority arrivals do not preempt. Higher-priority
/// arrivals emit a distinct priority-preemption event and return the outgoing process
/// to the front of its current queue, retaining unused budget across resumption and
/// switching. Queue-dispatch metadata records level and budget at actual dispatch.
/// Optional MLFQ boosts occur at positive multiples of the interval from time zero.
/// A boost concatenates ready queues by priority and FIFO order, appends an unfinished
/// running process only if it has not already requeued, then resets all those processes
/// to queue zero with full budgets. Not-yet-arrived processes are unaffected. Completion,
/// arrivals, and expiration/demotion precede a simultaneous boost. A boost ends the CPU
/// interval even for same-process continuation; only a different process incurs normal
/// preemption and switching. First-dispatch times are preserved.
/// Boosts during switching update queues without extending or restarting overhead.
/// At switch-end: finish switching, admit same-time arrivals, boost, then dispatch.
/// Ineffective idle boost ticks are skipped arithmetically. Nothing is scheduled after
/// final completion, and unrepresentable hypothetical future boost times cause no error.
pub fn execute_cpu(
    workload: &CpuWorkload,
    options: CpuExecutionOptions,
) -> Result<CpuExecutionResult, ExecutionError> {
    execute_cpu_internal(
        workload,
        &mut TraceCollector::new(options.output_mode),
        false,
    )
}

/// Execute with explicit resource budgets; exhaustion returns no partial result.
/// Existing native entry points remain unlimited for compatibility.
pub fn execute_cpu_with_limits(
    workload: &CpuWorkload,
    options: CpuExecutionOptions,
    limits: CpuExecutionLimits,
) -> Result<CpuExecutionResult, ExecutionError> {
    let mut trace = TraceCollector::new(options.output_mode);
    trace.limits = Some(limits);
    execute_cpu_internal(workload, &mut trace, false)
}

fn execute_cpu_internal(
    workload: &CpuWorkload,
    trace: &mut TraceCollector,
    fcfs_only: bool,
) -> Result<CpuExecutionResult, ExecutionError> {
    let work = Work::new(workload.processes.len() as u64, None);
    trace.work = work.clone();
    crate::session::finish(work, execute_cpu_cooperative(workload, trace, fcfs_only))
}

/// Owns the suspended scheduler, retaining timestamps and policy queues between advances.
pub fn cpu_session(
    workload: CpuWorkload,
    options: CpuExecutionOptions,
    limits: Option<CpuExecutionLimits>,
    work_limit: Option<u64>,
) -> ExecutionSession<CpuExecutionResult, ExecutionError> {
    let work = Work::new(workload.processes.len() as u64, work_limit);
    let inside = work.clone();
    ExecutionSession::new(work, async move {
        let mut trace = TraceCollector::new(options.output_mode);
        trace.limits = limits;
        trace.work = inside;
        execute_cpu_cooperative(&workload, &mut trace, false).await
    })
}

async fn execute_cpu_cooperative(
    workload: &CpuWorkload,
    trace: &mut TraceCollector,
    fcfs_only: bool,
) -> Result<CpuExecutionResult, ExecutionError> {
    let errors = workload.validate_cooperative(&trace.work).await?;
    if !errors.is_empty() {
        return Err(ExecutionError::InvalidInput { errors });
    }
    let policy = match (&workload.algorithm, fcfs_only) {
        (Algorithm::Fcfs {}, _) => SelectionPolicy::Fcfs,
        (Algorithm::Sjf {}, false) => SelectionPolicy::Sjf,
        (Algorithm::Srtf {}, false) => SelectionPolicy::Srtf,
        (Algorithm::RoundRobin { time_quantum }, false) => SelectionPolicy::RoundRobin {
            time_quantum: *time_quantum,
        },
        (Algorithm::Mlfq { time_quantums, .. }, false) => {
            // Queue levels are serialized as JavaScript-safe integers in trace metadata.
            if time_quantums.len() as u128 > u128::from(MAX_SAFE_INTEGER) {
                return Err(ExecutionError::InvalidAggregateState {});
            }
            SelectionPolicy::Mlfq { time_quantums }
        }
        _ => {
            return Err(ExecutionError::UnsupportedAlgorithm {
                algorithm: workload.algorithm.clone(),
            });
        }
    };

    let mut sorted = BinaryHeap::new();
    for (index, process) in workload.processes.iter().enumerate() {
        trace
            .work
            .unit()
            .await
            .map_err(|_| ExecutionError::ExecutionLimitExceeded {})?;
        trace.work.preprocessed();
        sorted.push(Reverse((process.arrival_time, index)));
    }
    let mut order = Vec::new();
    while let Some(Reverse((_, index))) = sorted.pop() {
        trace
            .work
            .unit()
            .await
            .map_err(|_| ExecutionError::ExecutionLimitExceeded {})?;
        order.push(index);
    }
    let mut run = CpuExecutionResult {
        trace: None,
        final_time: 0,
        metrics: Vec::new(),
        aggregates: AggregateMetrics::default(),
    };
    let mut timestamps = Vec::new();
    let mut remaining = Vec::new();
    for process in &workload.processes {
        trace
            .work
            .unit()
            .await
            .map_err(|_| ExecutionError::ExecutionLimitExceeded {})?;
        timestamps.push(ProcessTimestamps::default());
        remaining.push(process.cpu_burst);
    }
    let mut arrivals = order.iter().peekable();
    let mut ready = ReadyQueue::new(policy, workload.processes.len(), &trace.work).await?;
    let interval = match &workload.algorithm {
        Algorithm::Mlfq {
            priority_boost_interval,
            ..
        } => *priority_boost_interval,
        _ => None,
    };
    let mut boosts = BoostClock::new(interval);
    let mut previous: Option<usize> = None;
    let mut context_switch_time = 0_u64;
    let mut context_switch_count = 0_u64;
    trace.work.phase(ExecutionPhase::Execution);
    while !ready.is_empty() || arrivals.peek().is_some() {
        trace.step().await?;
        if ready.is_empty()
            && let Some(&&next) = arrivals.peek()
        {
            let next_arrival = workload.processes[next].arrival_time;
            if run.final_time < next_arrival {
                trace.collect(|history| {
                    history.intervals.push(CpuInterval::Idle {
                        start: run.final_time,
                        end: next_arrival,
                    })
                })?;
                run.final_time = next_arrival;
                boosts.skip_idle_to(next_arrival);
                previous = None;
            }
        }
        admit_arrivals(
            workload,
            &mut arrivals,
            &remaining,
            &mut ready,
            policy,
            trace,
            Bound::Included(run.final_time),
        )
        .await?;
        if boosts.due(run.final_time) {
            ready
                .boost(policy, None, workload, trace, run.final_time)
                .await?;
            boosts.advance();
        }
        if let Some(outgoing) = previous
            && ready.peek().is_some_and(|incoming| incoming != outgoing)
        {
            context_switch_count = context_switch_count
                .checked_add(1)
                .filter(|&count| count <= MAX_SAFE_INTEGER)
                .ok_or(ExecutionError::InvalidAggregateState {})?;
            let overhead = workload.context_switch_overhead;
            if overhead > 0 {
                let start = run.final_time;
                let end = start
                    .checked_add(overhead)
                    .filter(|&time| time <= MAX_SAFE_INTEGER)
                    .ok_or(ExecutionError::ContextSwitchOverflow {
                        start,
                        context_switch_overhead: overhead,
                    })?;
                context_switch_time = context_switch_time
                    .checked_add(overhead)
                    .filter(|&time| time <= MAX_SAFE_INTEGER)
                    .ok_or(ExecutionError::InvalidAggregateState {})?;
                trace.collect(|history| {
                    history.events.push(CpuEvent::ContextSwitchStart {
                        from_process_id: workload.processes[outgoing].id.clone(),
                        time: start,
                    })
                })?;
                while let Some(time) = boosts.next.filter(|&time| time < end) {
                    admit_arrivals(
                        workload,
                        &mut arrivals,
                        &remaining,
                        &mut ready,
                        policy,
                        trace,
                        Bound::Included(time),
                    )
                    .await?;
                    ready.boost(policy, None, workload, trace, time).await?;
                    boosts.advance();
                }
                admit_arrivals(
                    workload,
                    &mut arrivals,
                    &remaining,
                    &mut ready,
                    policy,
                    trace,
                    Bound::Excluded(end),
                )
                .await?;
                run.final_time = end;
                trace.collect(|history| {
                    history
                        .intervals
                        .push(CpuInterval::ContextSwitch { start, end });
                    history
                        .events
                        .push(CpuEvent::ContextSwitchEnd { time: end });
                })?;
                admit_arrivals(
                    workload,
                    &mut arrivals,
                    &remaining,
                    &mut ready,
                    policy,
                    trace,
                    Bound::Included(end),
                )
                .await?;
                if boosts.due(end) {
                    ready.boost(policy, None, workload, trace, end).await?;
                    boosts.advance();
                }
            }
        }
        let Some(index) = ready.pop() else {
            break;
        };
        previous = Some(index);
        let process = &workload.processes[index];
        let segment_start = run.final_time;
        let slice_duration = ready.slice_duration(policy, index, remaining[index]);
        let slice_end = segment_start
            .checked_add(slice_duration)
            .filter(|&time| time <= MAX_SAFE_INTEGER)
            .ok_or_else(|| ExecutionError::TimestampOverflow {
                process_id: process.id.clone(),
                start: segment_start,
                cpu_burst: slice_duration,
            })?;
        timestamps[index]
            .first_dispatch
            .get_or_insert(segment_start);
        trace.collect(|history| {
            history.events.push(CpuEvent::Dispatch {
                process_id: process.id.clone(),
                time: segment_start,
            })
        })?;
        if let Some((queue_level, remaining_budget)) = ready.queue_state(index) {
            trace.collect(|history| {
                history.events.push(CpuEvent::QueueDispatch {
                    process_id: process.id.clone(),
                    time: segment_start,
                    queue_level,
                    remaining_budget,
                })
            })?;
        }
        loop {
            trace.step().await?;
            let start = run.final_time;
            let next_time = arrivals.peek().map_or(slice_end, |&&next| {
                workload.processes[next].arrival_time.min(slice_end)
            });
            let next_time = boosts.next.map_or(next_time, |time| time.min(next_time));
            let invalid = || ExecutionError::InconsistentProcessState {
                process_id: process.id.clone(),
            };
            let elapsed = next_time.checked_sub(start).ok_or_else(invalid)?;
            remaining[index] = remaining[index].checked_sub(elapsed).ok_or_else(invalid)?;
            ready.consume_budget(index, elapsed).ok_or_else(invalid)?;
            timestamps[index].executed_time = timestamps[index]
                .executed_time
                .checked_add(elapsed)
                .ok_or_else(invalid)?;
            run.final_time = next_time;
            if remaining[index] == 0 {
                timestamps[index].completion = Some(next_time);
                trace.work.completed();
                trace.collect(|history| {
                    history.intervals.push(CpuInterval::Execution {
                        process_id: process.id.clone(),
                        start: segment_start,
                        end: next_time,
                    });
                    history.events.push(CpuEvent::Completion {
                        process_id: process.id.clone(),
                        time: next_time,
                    });
                })?;
                break;
            }
            // Admit the entire batch before preemption or Round Robin requeueing.
            admit_arrivals(
                workload,
                &mut arrivals,
                &remaining,
                &mut ready,
                policy,
                trace,
                Bound::Included(next_time),
            )
            .await?;
            if next_time == slice_end {
                trace.collect(|history| {
                    history.intervals.push(CpuInterval::Execution {
                        process_id: process.id.clone(),
                        start: segment_start,
                        end: next_time,
                    });
                    history.events.push(CpuEvent::QuantumExpiration {
                        process_id: process.id.clone(),
                        time: next_time,
                        remaining_time: remaining[index],
                    });
                })?;
                if let Some((from_queue, to_queue, remaining_budget)) =
                    ready.renew_budget(policy, index)
                    && from_queue != to_queue
                {
                    trace.collect(|history| {
                        history.events.push(CpuEvent::QueueLevelChange {
                            process_id: process.id.clone(),
                            time: next_time,
                            from_queue,
                            to_queue,
                            remaining_budget,
                        })
                    })?;
                }
                ready.push(policy, process, index, remaining[index]);
                break;
            }
            if boosts.due(next_time) {
                trace.collect(|history| {
                    history.intervals.push(CpuInterval::Execution {
                        process_id: process.id.clone(),
                        start: segment_start,
                        end: next_time,
                    })
                })?;
                ready
                    .boost(policy, Some(index), workload, trace, next_time)
                    .await?;
                boosts.advance();
                if ready.peek() != Some(index)
                    && let Some((queue_level, remaining_budget)) = ready.queue_state(index)
                {
                    trace.collect(|history| {
                        history.events.push(CpuEvent::PriorityPreemption {
                            process_id: process.id.clone(),
                            time: next_time,
                            remaining_time: remaining[index],
                            queue_level,
                            remaining_budget,
                        })
                    })?;
                }
                break;
            }
            if policy.should_preempt(index, remaining[index], &ready) {
                trace.collect(|history| {
                    history.intervals.push(CpuInterval::Execution {
                        process_id: process.id.clone(),
                        start: segment_start,
                        end: next_time,
                    });
                    if let Some((queue_level, remaining_budget)) = ready.queue_state(index) {
                        history.events.push(CpuEvent::PriorityPreemption {
                            process_id: process.id.clone(),
                            time: next_time,
                            remaining_time: remaining[index],
                            queue_level,
                            remaining_budget,
                        });
                    } else {
                        history.events.push(CpuEvent::Preemption {
                            process_id: process.id.clone(),
                            time: next_time,
                            remaining_time: remaining[index],
                        });
                    }
                })?;
                ready.push_preempted(policy, process, index, remaining[index]);
                break;
            }
        }
    }
    trace.work.phase(ExecutionPhase::Finalizing);
    for (process, timestamps) in workload.processes.iter().zip(timestamps) {
        trace
            .work
            .unit()
            .await
            .map_err(|_| ExecutionError::ExecutionLimitExceeded {})?;
        run.metrics.push(process_metrics(process, timestamps)?);
    }
    run.aggregates = aggregate_metrics_cooperative(
        workload,
        &run.metrics,
        run.final_time,
        context_switch_time,
        context_switch_count,
        &trace.work,
    )
    .await?;
    if let Some(history) = &mut trace.history {
        history.inspection = Some(
            inspection::build(
                workload,
                policy,
                &history.events,
                &mut trace.limits,
                &trace.work,
            )
            .await?,
        );
    }
    run.trace = trace.history.take();
    Ok(run)
}

#[cfg(test)]
fn aggregate_metrics(
    workload: &CpuWorkload,
    metrics: &[ProcessMetrics],
    duration: u64,
    switch_time: u64,
    switch_count: u64,
) -> Result<AggregateMetrics, ExecutionError> {
    let work = Work::new(0, None);
    crate::session::finish(
        work.clone(),
        aggregate_metrics_cooperative(
            workload,
            metrics,
            duration,
            switch_time,
            switch_count,
            &work,
        ),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn aggregate_switch_duration_rejects_inconsistent_or_unsafe_totals() {
        let workload = CpuWorkload {
            processes: vec![ProcessInput {
                id: "P".into(),
                arrival_time: 0,
                cpu_burst: 1,
            }],
            algorithm: Algorithm::Fcfs {},
            context_switch_overhead: 0,
        };
        let run = execute_fcfs(&workload).unwrap();
        for (duration, switch_time, switch_count) in [
            (1, 1, 1),
            (MAX_SAFE_INTEGER, MAX_SAFE_INTEGER, 1),
            (MAX_SAFE_INTEGER, MAX_SAFE_INTEGER + 1, 1),
            (1, 0, MAX_SAFE_INTEGER + 1),
        ] {
            assert_eq!(
                aggregate_metrics(&workload, &run.metrics, duration, switch_time, switch_count),
                Err(ExecutionError::InvalidAggregateState {})
            );
        }
    }

    #[test]
    fn summary_execution_never_invokes_history_builders() {
        let mut workload = CpuWorkload {
            processes: vec![
                ProcessInput {
                    id: "A".into(),
                    arrival_time: 2,
                    cpu_burst: 4,
                },
                ProcessInput {
                    id: "B".into(),
                    arrival_time: 3,
                    cpu_burst: 1,
                },
                ProcessInput {
                    id: "C".into(),
                    arrival_time: 10,
                    cpu_burst: 1,
                },
            ],
            algorithm: Algorithm::Fcfs {},
            context_switch_overhead: 0,
        };
        for algorithm in [
            Algorithm::Fcfs {},
            Algorithm::Sjf {},
            Algorithm::Srtf {},
            Algorithm::RoundRobin { time_quantum: 2 },
            Algorithm::Mlfq {
                time_quantums: vec![2, 4],
                priority_boost_interval: None,
            },
            Algorithm::Mlfq {
                time_quantums: vec![2, 4],
                priority_boost_interval: Some(3),
            },
        ] {
            workload.algorithm = algorithm;
            for overhead in [0, 2] {
                workload.context_switch_overhead = overhead;
                let mut summary_collector = TraceCollector::new(CpuOutputMode::Summary);
                let summary =
                    execute_cpu_internal(&workload, &mut summary_collector, false).unwrap();
                assert_eq!(summary_collector.collections, 0);
                assert!(summary_collector.history.is_none());
                assert!(summary.trace.is_none());
                // A lazy builder would panic if the disabled collection gate invoked it.
                summary_collector
                    .collect(|_| panic!("Summary execution must not build history."))
                    .unwrap();

                let mut trace_collector = TraceCollector::new(CpuOutputMode::Trace);
                let trace = execute_cpu_internal(&workload, &mut trace_collector, false).unwrap();
                let history = trace.trace.unwrap();
                assert!(!history.events.is_empty());
                assert!(!history.intervals.is_empty());
                assert!(trace_collector.collections > 0);
                assert_eq!(summary.final_time, trace.final_time);
                assert_eq!(summary.metrics, trace.metrics);
                assert_eq!(summary.aggregates, trace.aggregates);
            }
        }
    }

    #[test]
    fn inconsistent_timestamps_return_a_structured_error() {
        let process = ProcessInput {
            id: " P ".into(),
            arrival_time: 2,
            cpu_burst: 3,
        };
        let expected = ExecutionError::InconsistentProcessState {
            process_id: process.id.clone(),
        };
        for (first_dispatch, completion) in [
            (None, None),
            (None, Some(5)),
            (Some(2), None),
            (Some(1), Some(4)), // Dispatch before arrival.
            (Some(5), Some(4)), // Completion before dispatch.
            (Some(2), Some(4)), // Burst duration mismatch.
            (Some(MAX_SAFE_INTEGER - 2), Some(MAX_SAFE_INTEGER + 1)),
        ] {
            assert_eq!(
                process_metrics(
                    &process,
                    ProcessTimestamps {
                        first_dispatch,
                        completion,
                        executed_time: process.cpu_burst,
                    }
                ),
                Err(expected.clone())
            );
        }
        for executed_time in [0, 2, 4] {
            assert_eq!(
                process_metrics(
                    &process,
                    ProcessTimestamps {
                        first_dispatch: Some(2),
                        completion: Some(8),
                        executed_time,
                    }
                ),
                Err(expected.clone())
            );
        }
        let encoded = serde_json::to_value(&expected).unwrap();
        assert_eq!(
            encoded,
            serde_json::json!({"type":"inconsistentProcessState", "processId":" P "})
        );
        assert_eq!(
            serde_json::from_value::<ExecutionError>(encoded).unwrap(),
            expected
        );
    }

    #[test]
    fn metrics_need_only_input_and_recorded_timestamps() {
        let process = ProcessInput {
            id: "P".into(),
            arrival_time: 1,
            cpu_burst: 2,
        };
        assert_eq!(
            process_metrics(
                &process,
                ProcessTimestamps {
                    first_dispatch: Some(5),
                    completion: Some(7),
                    executed_time: 2,
                }
            ),
            Ok(ProcessMetrics {
                process_id: "P".into(),
                completion_time: 7,
                turnaround_time: 6,
                waiting_time: 4,
                response_time: 4,
            })
        );
    }
}
