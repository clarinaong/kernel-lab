//! Page replacement inputs with camelCase fields and a `type`-tagged algorithm.
//!
//! Deserialization rejects unknown fields, unknown policies, and values that are
//! not unsigned integers. Call [`MemoryWorkload::validate`] afterward for semantic
//! validation. [`execute_fifo`] validates inputs and executes FIFO without browser APIs.

use crate::session::{ExecutionPhase, ExecutionSession, Work};
use std::cmp::Reverse;
use std::collections::{BTreeSet, HashMap, VecDeque};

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

/// Inputs to a page replacement simulation, with reference order preserved.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MemoryWorkload {
    /// Replacement policy and its tagged serialization representation.
    pub algorithm: Algorithm,
    /// Positive number of frames, at most [`MAX_SAFE_INTEGER`].
    /// May exceed the number of references or distinct pages. Validation does not
    /// allocate these frames; FIFO stores only occupied slots.
    pub frame_count: u64,
    /// Ordered page identifiers, each between zero and [`MAX_SAFE_INTEGER`], inclusive.
    /// Empty lists and repeated identifiers are valid; no sorting or deduplication occurs.
    pub references: Vec<u64>,
}

/// A semantic validation issue, following the CPU input error structure.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[cfg_attr(feature = "typescript", ts(rename = "MemoryValidationError"))]
pub struct ValidationError {
    /// RFC 6901 JSON Pointer to the serialized field, including a reference index.
    pub field: String,
    /// Machine-readable reason, with a human-readable [`ValidationCode::message`].
    pub code: ValidationCode,
}

/// Reasons page replacement inputs are semantically invalid.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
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
    /// count are checked; execution allocation failures are reported separately.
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
            work.unit()
                .await
                .map_err(|_| ExecutionError::ExecutionLimitExceeded {})?;
            if *page > MAX_SAFE_INTEGER {
                errors.push(ValidationError {
                    field: format!("/references/{index}"),
                    code: ValidationCode::ExceedsMaxSafeInteger,
                });
            }
        }
        Ok(errors)
    }
}

/// Hit or fault for one reference; a hit never changes FIFO order.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum ReferenceOutcome {
    Hit,
    Fault,
}

/// One compact frame delta, in original reference order, without a frame snapshot.
/// Reference indices are zero-based positions, never elapsed CPU time.
/// On a fault, replace `frame_index` with `page`; on a hit, frames are unchanged.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MemoryEvent {
    pub reference_index: u64,
    pub page: u64,
    pub outcome: ReferenceOutcome,
    pub frame_index: u64,
    /// `None` serializes as null for hits and faults filling an empty frame.
    pub evicted_page: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "typescript", ts(optional))]
    pub clock: Option<ClockEvent>,
}

/// Clock delta: hand positions bracket the reference, cleared slots follow scan
/// order, and the accessed slot ends with its reference bit set.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ClockEvent {
    pub hand_before: u64,
    pub hand_after: u64,
    pub cleared_frames: Vec<u64>,
    pub reference_bit: bool,
}

/// Clock starts at hand zero with no occupied bits. Bits are indexed by stable
/// occupied frame indices only; unused configured frames consume no storage.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ClockState {
    pub hand: u64,
    pub reference_bits: Vec<bool>,
}

/// An occupied slot with a stable zero-based index. Page zero is an ordinary page.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OccupiedFrame {
    pub frame_index: u64,
    pub page: u64,
}

/// Reference counts, not CPU durations. Hits plus faults equals processed references;
/// an eviction counts only a fault replacing an occupied slot. Rates are hits or
/// faults divided by processed references, as fractions in [0, 1], or zero if empty.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MemoryMetrics {
    pub processed_references: u64,
    pub hits: u64,
    pub faults: u64,
    pub evictions: u64,
    pub hit_rate: f64,
    pub fault_rate: f64,
}

/// Completed FIFO run, with one event per reference and final occupied slots in
/// ascending frame-index order. Empty slots are omitted, so storage never scales
/// with the configured frame count alone. Empty workloads have empty vectors.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MemoryRun {
    pub events: Vec<MemoryEvent>,
    pub final_frames: Vec<OccupiedFrame>,
    pub metrics: MemoryMetrics,
}

/// Reuses the CPU trace/summary choice; memory retains reference events only in trace mode.
pub use crate::scheduling::CpuOutputMode as MemoryOutputMode;

/// Execution options independent of workload configuration.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MemoryExecutionOptions {
    pub output_mode: MemoryOutputMode,
}

/// Memory results in either mode. None serializes as null (omitted history),
/// distinct from Some(empty events) for a collected empty trace.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MemoryExecutionResult {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "typescript", ts(optional))]
    pub clock: Option<ClockState>,
    pub events: Option<Vec<MemoryEvent>>,
    pub final_frames: Vec<OccupiedFrame>,
    pub metrics: MemoryMetrics,
}

fn collect_event(events: &mut Option<Vec<MemoryEvent>>, build: impl FnOnce() -> MemoryEvent) {
    if let Some(events) = events {
        events.push(build());
    }
}

/// Structured execution failures; semantic validation precedes policy support checks.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[cfg_attr(feature = "typescript", ts(rename = "MemoryExecutionError"))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum ExecutionError {
    /// Resource budget exhausted; no partial result is returned.
    ExecutionLimitExceeded {},
    InvalidInput {
        errors: Vec<ValidationError>,
    },
    UnsupportedAlgorithm {
        algorithm: Algorithm,
    },
    /// A reference count, index, or counter cannot be represented safely.
    ArithmeticOverflow {},
    /// Storage for encountered pages or trace events could not be reserved.
    AllocationFailed {},
    /// Internal resident-page, slot, and queue bookkeeping disagree.
    InconsistentFrameState {},
}

impl std::fmt::Display for ExecutionError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Self::ExecutionLimitExceeded {} => "Memory execution budget exceeded.",
            Self::InvalidInput { .. } => "Invalid memory workload.",
            Self::UnsupportedAlgorithm { .. } => {
                "The selected replacement algorithm is unsupported."
            }
            Self::ArithmeticOverflow {} => {
                "Reference bookkeeping exceeds its supported integer range."
            }
            Self::AllocationFailed {} => "Could not allocate memory execution storage.",
            Self::InconsistentFrameState {} => "Resident frame bookkeeping is inconsistent.",
        })
    }
}

impl std::error::Error for ExecutionError {}

fn increment(value: &mut u64) -> Result<(), ExecutionError> {
    *value = value
        .checked_add(1)
        .filter(|n| *n <= MAX_SAFE_INTEGER)
        .ok_or(ExecutionError::ArithmeticOverflow {})?;
    Ok(())
}

/// Executes FIFO after validation, rejecting other valid policies as unsupported.
/// Empty frames fill in ascending index order; once full, the earliest loaded
/// resident page is evicted and its slot reused. Hits do not refresh queue order.
/// A resident lookup and FIFO queue avoid per-reference frame scans. All storage
/// grows with encountered pages/references, never with unused configured frames;
/// frame count stays u64, including on wasm32, with checked index conversions.
pub fn execute_fifo(workload: &MemoryWorkload) -> Result<MemoryRun, ExecutionError> {
    let result = execute_fifo_with_options(
        workload,
        MemoryExecutionOptions {
            output_mode: MemoryOutputMode::Trace,
        },
    )?;
    Ok(MemoryRun {
        events: result.events.unwrap_or_default(),
        final_frames: result.final_frames,
        metrics: result.metrics,
    })
}

/// Executes the same FIFO loop in both modes. Summary retains occupied frames and
/// metrics without reserving event storage or constructing reference events.
pub fn execute_fifo_with_options(
    workload: &MemoryWorkload,
    options: MemoryExecutionOptions,
) -> Result<MemoryExecutionResult, ExecutionError> {
    workload
        .validate()
        .map_err(|errors| ExecutionError::InvalidInput { errors })?;
    if !matches!(workload.algorithm, Algorithm::Fifo {}) {
        return Err(ExecutionError::UnsupportedAlgorithm {
            algorithm: workload.algorithm.clone(),
        });
    }
    execute_memory(workload, options)
}

/// Executes FIFO, LRU, or Optimal with shared frame management, metrics, and trace collection.
/// LRU orders resident pages by their last reference index; every hit refreshes
/// recency. The oldest access is evicted in logarithmic time without frame scans.
/// Events retain every access, allowing recency display without victim selection.
/// Summary retains only occupied frames and metrics, never reference history.
/// Optimal is an offline theoretical baseline using future knowledge. A reverse
/// pass records the next use strictly after each reference. Its ordered victim
/// set contains one entry per resident page: farthest use first, with no future
/// use preceding finite uses, and lowest frame index breaking ties.
pub fn execute_memory(
    workload: &MemoryWorkload,
    options: MemoryExecutionOptions,
) -> Result<MemoryExecutionResult, ExecutionError> {
    execute_memory_internal(workload, options, None)
}

/// Resource caps independent of replacement semantics. A work unit covers one
/// reference, one additional Optimal preprocessing entry, or one Clock slot
/// examined (including the final zero bit). Both output modes consume work.
/// Trace records count reference events and individual cleared-frame indices.
#[derive(Debug, Clone, Copy)]
pub struct MemoryExecutionLimits {
    pub processing_steps: u64,
    pub trace_records: usize,
}

impl MemoryExecutionLimits {
    fn work(&mut self, count: u64) -> Result<(), ExecutionError> {
        self.processing_steps = self
            .processing_steps
            .checked_sub(count)
            .ok_or(ExecutionError::ExecutionLimitExceeded {})?;
        Ok(())
    }
    fn records(&mut self, count: usize) -> Result<(), ExecutionError> {
        self.trace_records = self
            .trace_records
            .checked_sub(count)
            .ok_or(ExecutionError::ExecutionLimitExceeded {})?;
        Ok(())
    }
}

/// Bounded execution checks reference and trace sizes before validation/history
/// allocation. Existing native entry points retain their unlimited behavior.
pub fn execute_memory_with_limits(
    workload: &MemoryWorkload,
    options: MemoryExecutionOptions,
    limits: MemoryExecutionLimits,
) -> Result<MemoryExecutionResult, ExecutionError> {
    execute_memory_internal(workload, options, Some(limits))
}

fn execute_memory_internal(
    workload: &MemoryWorkload,
    options: MemoryExecutionOptions,
    limits: Option<MemoryExecutionLimits>,
) -> Result<MemoryExecutionResult, ExecutionError> {
    let work = Work::new(workload.references.len() as u64, None);
    crate::session::finish(
        work.clone(),
        execute_memory_cooperative(workload, options, limits, &work),
    )
}

/// Owned resumable execution. Work limits include preprocessing and Clock scans;
/// legacy policy/output limits remain independently enforced.
pub fn memory_session(
    workload: MemoryWorkload,
    options: MemoryExecutionOptions,
    limits: Option<MemoryExecutionLimits>,
    work_limit: Option<u64>,
) -> ExecutionSession<MemoryExecutionResult, ExecutionError> {
    let work = Work::new(workload.references.len() as u64, work_limit);
    let inside = work.clone();
    ExecutionSession::new(work, async move {
        execute_memory_cooperative(&workload, options, limits, &inside).await
    })
}

async fn execute_memory_cooperative(
    workload: &MemoryWorkload,
    options: MemoryExecutionOptions,
    mut limits: Option<MemoryExecutionLimits>,
    work: &Work,
) -> Result<MemoryExecutionResult, ExecutionError> {
    let reference_count = u64::try_from(workload.references.len())
        .map_err(|_| ExecutionError::ArithmeticOverflow {})?;
    if let Some(limits) = &mut limits {
        limits.work(reference_count)?;
        if matches!(workload.algorithm, Algorithm::Optimal {}) {
            limits.work(reference_count)?;
        }
        if matches!(options.output_mode, MemoryOutputMode::Trace) {
            limits.records(workload.references.len())?;
        }
    }
    let errors = workload.validate_cooperative(work).await?;
    if !errors.is_empty() {
        return Err(ExecutionError::InvalidInput { errors });
    }
    let count = u64::try_from(workload.references.len())
        .ok()
        .filter(|n| *n <= MAX_SAFE_INTEGER)
        .ok_or(ExecutionError::ArithmeticOverflow {})?;
    let mut events = match options.output_mode {
        MemoryOutputMode::Trace => {
            let mut events = Vec::new();
            events
                .try_reserve(workload.references.len())
                .map_err(|_| ExecutionError::AllocationFailed {})?;
            Some(events)
        }
        MemoryOutputMode::Summary => None,
    };
    let mut frames: Vec<OccupiedFrame> = Vec::new();
    let mut resident = HashMap::new();
    let mut fifo = VecDeque::new();
    let lru = matches!(workload.algorithm, Algorithm::Lru {});
    let optimal = matches!(workload.algorithm, Algorithm::Optimal {});
    let clock = matches!(workload.algorithm, Algorithm::Clock {});
    let mut clock_state = ClockState {
        hand: 0,
        reference_bits: Vec::new(),
    };
    let mut next_uses = Vec::new();
    if optimal {
        next_uses
            .try_reserve(workload.references.len())
            .map_err(|_| ExecutionError::AllocationFailed {})?;
        for _ in &workload.references {
            work.unit()
                .await
                .map_err(|_| ExecutionError::ExecutionLimitExceeded {})?;
            next_uses.push(u64::MAX);
        }
        let mut future = HashMap::new();
        for (index, &page) in workload.references.iter().enumerate().rev() {
            work.unit()
                .await
                .map_err(|_| ExecutionError::ExecutionLimitExceeded {})?;
            work.preprocessed();
            next_uses[index] = future.get(&page).copied().unwrap_or(u64::MAX);
            future
                .try_reserve(1)
                .map_err(|_| ExecutionError::AllocationFailed {})?;
            future.insert(
                page,
                u64::try_from(index).map_err(|_| ExecutionError::ArithmeticOverflow {})?,
            );
        }
    }
    let mut victims = BTreeSet::new();
    let mut resident_next = HashMap::new();
    let mut recency = BTreeSet::new();
    let mut last_access = HashMap::new();
    let mut metrics = MemoryMetrics::default();
    work.phase(ExecutionPhase::Execution);
    for (index, &page) in workload.references.iter().enumerate() {
        work.unit()
            .await
            .map_err(|_| ExecutionError::ExecutionLimitExceeded {})?;
        let reference_index =
            u64::try_from(index).map_err(|_| ExecutionError::ArithmeticOverflow {})?;
        let hand_before = clock_state.hand;
        let mut cleared_frames = Vec::new();
        let (outcome, frame_index, evicted_page) = if let Some(&frame_index) = resident.get(&page) {
            increment(&mut metrics.hits)?;
            (ReferenceOutcome::Hit, frame_index, None)
        } else {
            increment(&mut metrics.faults)?;
            let occupied =
                u64::try_from(frames.len()).map_err(|_| ExecutionError::ArithmeticOverflow {})?;
            let (frame_index, evicted_page) = if occupied < workload.frame_count {
                frames
                    .try_reserve(1)
                    .map_err(|_| ExecutionError::AllocationFailed {})?;
                if !lru && !optimal && !clock {
                    fifo.try_reserve(1)
                        .map_err(|_| ExecutionError::AllocationFailed {})?;
                }
                if clock {
                    clock_state
                        .reference_bits
                        .try_reserve(1)
                        .map_err(|_| ExecutionError::AllocationFailed {})?;
                    clock_state.reference_bits.push(false);
                }
                frames.push(OccupiedFrame {
                    frame_index: occupied,
                    page,
                });
                (occupied, None)
            } else {
                let (victim, frame_index) = if clock {
                    loop {
                        work.unit()
                            .await
                            .map_err(|_| ExecutionError::ExecutionLimitExceeded {})?;
                        if let Some(limits) = &mut limits {
                            limits.work(1)?;
                        }
                        let slot = usize::try_from(clock_state.hand)
                            .map_err(|_| ExecutionError::ArithmeticOverflow {})?;
                        let bit = clock_state
                            .reference_bits
                            .get_mut(slot)
                            .ok_or(ExecutionError::InconsistentFrameState {})?;
                        if !*bit {
                            break;
                        }
                        *bit = false;
                        if events.is_some() {
                            if let Some(limits) = &mut limits {
                                limits.records(1)?;
                            }
                            cleared_frames
                                .try_reserve(1)
                                .map_err(|_| ExecutionError::AllocationFailed {})?;
                            cleared_frames.push(clock_state.hand);
                        }
                        clock_state.hand = advance_hand(clock_state.hand, workload.frame_count)?;
                    }
                    let slot = usize::try_from(clock_state.hand)
                        .map_err(|_| ExecutionError::ArithmeticOverflow {})?;
                    (
                        frames
                            .get(slot)
                            .ok_or(ExecutionError::InconsistentFrameState {})?
                            .page,
                        clock_state.hand,
                    )
                } else if optimal {
                    let (Reverse(next), frame_index, victim) = victims
                        .pop_first()
                        .ok_or(ExecutionError::InconsistentFrameState {})?;
                    if resident_next.remove(&victim) != Some(next) {
                        return Err(ExecutionError::InconsistentFrameState {});
                    }
                    (victim, frame_index)
                } else if lru {
                    let (last, victim) = recency
                        .pop_first()
                        .ok_or(ExecutionError::InconsistentFrameState {})?;
                    if last_access.remove(&victim) != Some(last) {
                        return Err(ExecutionError::InconsistentFrameState {});
                    }
                    let frame = *resident
                        .get(&victim)
                        .ok_or(ExecutionError::InconsistentFrameState {})?;
                    (victim, frame)
                } else {
                    fifo.pop_front()
                        .ok_or(ExecutionError::InconsistentFrameState {})?
                };
                if resident.remove(&victim) != Some(frame_index) {
                    return Err(ExecutionError::InconsistentFrameState {});
                }
                let slot = usize::try_from(frame_index)
                    .map_err(|_| ExecutionError::ArithmeticOverflow {})?;
                let frame = frames
                    .get_mut(slot)
                    .ok_or(ExecutionError::InconsistentFrameState {})?;
                frame.page = page;
                increment(&mut metrics.evictions)?;
                (frame_index, Some(victim))
            };
            // Removals can leave hash-table tombstones; reserve before every
            // insertion so even replacement-driven rehashing reports failure.
            resident
                .try_reserve(1)
                .map_err(|_| ExecutionError::AllocationFailed {})?;
            resident.insert(page, frame_index);
            if !lru && !optimal && !clock {
                fifo.push_back((page, frame_index));
            }
            (ReferenceOutcome::Fault, frame_index, evicted_page)
        };
        if lru {
            if let Some(previous) = last_access.remove(&page) {
                recency.remove(&(previous, page));
            }
            last_access
                .try_reserve(1)
                .map_err(|_| ExecutionError::AllocationFailed {})?;
            last_access.insert(page, reference_index);
            recency.insert((reference_index, page));
        }
        if optimal {
            if let Some(previous) = resident_next.remove(&page) {
                victims.remove(&(Reverse(previous), frame_index, page));
            }
            let next = next_uses[index];
            resident_next
                .try_reserve(1)
                .map_err(|_| ExecutionError::AllocationFailed {})?;
            resident_next.insert(page, next);
            victims.insert((Reverse(next), frame_index, page));
        }
        if clock {
            let slot =
                usize::try_from(frame_index).map_err(|_| ExecutionError::ArithmeticOverflow {})?;
            *clock_state
                .reference_bits
                .get_mut(slot)
                .ok_or(ExecutionError::InconsistentFrameState {})? = true;
            if outcome == ReferenceOutcome::Fault {
                clock_state.hand = advance_hand(frame_index, workload.frame_count)?;
            }
        }
        work.completed();
        collect_event(&mut events, || MemoryEvent {
            reference_index,
            page,
            outcome,
            frame_index,
            evicted_page,
            clock: clock.then_some(ClockEvent {
                hand_before,
                hand_after: clock_state.hand,
                cleared_frames,
                reference_bit: true,
            }),
        });
    }
    work.phase(ExecutionPhase::Finalizing);
    metrics.processed_references = count;
    if count != 0 {
        metrics.hit_rate = metrics.hits as f64 / count as f64;
        metrics.fault_rate = metrics.faults as f64 / count as f64;
    }
    Ok(MemoryExecutionResult {
        clock: clock.then_some(clock_state),
        events,
        final_frames: frames,
        metrics,
    })
}

// Loads advance once; hits leave the hand fixed. Full-frame scans clear bits
// until finding zero, wrapping at the configured count using checked arithmetic.
fn advance_hand(hand: u64, count: u64) -> Result<u64, ExecutionError> {
    let next = hand
        .checked_add(1)
        .ok_or(ExecutionError::ArithmeticOverflow {})?;
    Ok(if next == count { 0 } else { next })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn summary_never_invokes_event_builder() {
        collect_event(&mut None, || panic!("summary constructed an event"));
    }
}
