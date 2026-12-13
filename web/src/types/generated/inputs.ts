// Generated file; do not edit manually.

export type ExecutionProgress = { phase: ExecutionPhase, completed: number, total: number, preprocessed: number, workUnits: number, };

export type ExecutionPhase = "preprocessing" | "execution" | "finalizing";

/**
 * A compact update. Only the terminal update contains the final engine result.
 */

export type SessionUpdate<T> = { progress: ExecutionProgress, result: T | null, };

/**
 * One process, retaining its identifier exactly as supplied.
 */

export type ProcessInput = {
/**
 * Nonblank identifier, unique by exact string equality within the workload.
 */
id: string,
/**
 * Nonnegative arrival time in simulated ticks, at most [`MAX_SAFE_INTEGER`].
 */
arrivalTime: number,
/**
 * Positive CPU burst duration in simulated ticks, at most [`MAX_SAFE_INTEGER`].
 */
cpuBurst: number, };

/**
 * Scheduling policy and only the options applicable to that policy.
 *
 * Serialized as an object such as `{"type":"roundRobin","timeQuantum":4}`.
 * Empty struct variants also reject unknown fields. SJF is non-preemptive;
 * SRTF denotes shortest remaining time first. This type defines inputs only.
 */

export type SchedulingAlgorithm = { "type": "fcfs", } | { "type": "sjf", } | { "type": "srtf", } | { "type": "roundRobin",
/**
 * Positive ticks per quantum, at most [`MAX_SAFE_INTEGER`].
 */
timeQuantum: number, } | { "type": "mlfq",
/**
 * Nonempty positive tick quantums, ordered highest to lowest priority.
 * Each must be at most [`MAX_SAFE_INTEGER`].
 */
timeQuantums: Array<number>,
/**
 * Positive ticks between boosts, at most [`MAX_SAFE_INTEGER`].
 * `None` disables boosts and serializes as `null`; omission also means `None`.
 */
priorityBoostInterval?: number | null, };

/**
 * A CPU workload. An empty process list is valid and input order is preserved.
 */

export type CpuWorkload = {
/**
 * Processes in input order, retained for future deterministic tie-breaking.
 */
processes: Array<ProcessInput>,
/**
 * Policy and its associated options.
 */
algorithm: SchedulingAlgorithm,
/**
 * Nonnegative context-switch overhead in ticks, at most [`MAX_SAFE_INTEGER`].
 */
contextSwitchOverhead: number, };

/**
 * Reasons a workload is semantically invalid.
 */

export type SchedulingValidationCode = "BlankIdentifier" | "DuplicateIdentifier" | "MustBePositive" | "ExceedsMaxSafeInteger" | "EmptyTimeQuantums" | "TotalBurstExceedsMaxSafeInteger";

/**
 * A semantic validation issue addressed by an RFC 6901 JSON Pointer.
 */

export type SchedulingValidationError = {
/**
 * Serialized field path; `/processes` identifies the total CPU burst constraint.
 */
field: string,
/**
 * Machine-readable reason, with a human-readable [`ValidationCode::message`].
 */
code: SchedulingValidationCode, };

/**
 * A process lifecycle event. Times are integer simulated ticks.
 *
 * At equal timestamps, completion precedes arrivals (in input order), then dispatch.
 * If arrivals cause SRTF preemption, all arrivals precede preemption, then dispatch.
 * At Round Robin slice boundaries, completion precedes arrivals, then (if unfinished)
 * quantum expiration and requeueing, then dispatch. Completion never emits expiration.
 * Positive switching follows completion/expiration/preemption. Switch-end precedes
 * arrivals at that exact timestamp, then dispatch; earlier arrivals keep their times.
 * MLFQ emits queue-dispatch metadata after dispatch, and queue-level changes after
 * quantum expiration. Higher-priority arrivals precede priority-preemption events.
 * At a boost boundary: completion, arrivals, expiration/demotion, then boost, then
 * any preemption/switch/dispatch. A boost records one reset rather than individual
 * queue-level changes. Final completion never triggers further boosts.
 */

export type CpuEvent = { "type": "arrival", processId: string, time: number, } | { "type": "dispatch", processId: string, time: number, } | { "type": "completion", processId: string, time: number, } | { "type": "preemption", processId: string, time: number, remainingTime: number, } | { "type": "quantumExpiration", processId: string, time: number, remainingTime: number, } | { "type": "queueDispatch", processId: string, time: number, queueLevel: number, remainingBudget: number, } | { "type": "queueLevelChange", processId: string, time: number, fromQueue: number, toQueue: number, remainingBudget: number, } | { "type": "priorityPreemption", processId: string, time: number, remainingTime: number, queueLevel: number, remainingBudget: number, } | { "type": "priorityBoost", time: number, queueOrder: Array<string>, remainingBudget: number, } | { "type": "contextSwitchStart", fromProcessId: string, time: number, } | { "type": "contextSwitchEnd", time: number, };

/**
 * A nonempty half-open CPU interval `[start, end)`.
 */

export type CpuInterval = { "type": "execution", processId: string, start: number, end: number, } | { "type": "idle", start: number, end: number, } | { "type": "contextSwitch", start: number, end: number, };

/**
 * Per-process metrics for CPU-only scheduling, in integer simulated ticks.
 * Waiting and response include switching experienced after arrival.
 */

export type ProcessMetrics = {
/**
 * Process identifier, preserved exactly as supplied.
 */
processId: string,
/**
 * Timestamp when the process finishes its final CPU burst.
 */
completionTime: number,
/**
 * Completion time minus arrival time.
 */
turnaroundTime: number,
/**
 * Turnaround time minus total CPU burst duration.
 * This formula applies to the current CPU-only workload, not future I/O workloads.
 */
waitingTime: number,
/**
 * First dispatch time minus arrival time.
 */
responseTime: number, };

/**
 * Latency statistics in simulated ticks across completed processes.
 * Empty distributions serialize all three fields as `null`.
 */

export type LatencyMetrics = {
/**
 * Arithmetic mean, using a checked wide integer sum before floating-point division.
 */
mean: number | null,
/**
 * Nearest-rank 50th percentile: ascending sample at one-based rank ceil(50 * count / 100).
 */
p50: number | null,
/**
 * Nearest-rank 95th percentile: ascending sample at one-based rank ceil(95 * count / 100).
 */
p95: number | null, };

/**
 * CPU statistics over time zero through final completion, including all idle time.
 * Counts, durations, utilization, and throughput are zero for an empty workload;
 * its latency distributions contain `null` means and percentiles.
 */

export type AggregateMetrics = {
/**
 * Number of completed processes.
 */
completedProcesses: number,
/**
 * Final completion timestamp in simulated ticks, or zero when empty.
 */
totalDuration: number,
/**
 * Sum of executed CPU bursts in simulated ticks.
 */
busyTime: number,
/**
 * Ticks with no ready/running process or switch: duration minus busy and switch time.
 */
idleTime: number,
/**
 * Total ticks spent switching, excluding useful CPU work and idle time.
 */
contextSwitchTime: number,
/**
 * Direct changes between distinct processes, including switches with zero overhead.
 * Initial dispatch, dispatch after idle, same-process slices, and final completion do not count.
 */
contextSwitchCount: number,
/**
 * Busy time divided by total duration, as a fraction in [0, 1]; zero when empty.
 */
cpuUtilization: number,
/**
 * Completed processes per simulated tick; zero when empty. No seconds conversion.
 */
throughput: number,
/**
 * Waiting-time mean and nearest-rank percentiles in simulated ticks.
 */
waiting: LatencyMetrics,
/**
 * Turnaround-time mean and nearest-rank percentiles in simulated ticks.
 */
turnaround: LatencyMetrics,
/**
 * Response-time mean and nearest-rank percentiles in simulated ticks.
 */
response: LatencyMetrics, };

/**
 * A completed run, with chronological events and contiguous CPU intervals from zero.
 * An empty workload has no events, intervals, or per-process metrics, zero final time,
 * and zero aggregates with null latency statistics.
 */

export type CpuRun = { events: Array<CpuEvent>, intervals: Array<CpuInterval>, finalTime: number,
/**
 * One metrics record per process, in original workload input order.
 */
metrics: Array<ProcessMetrics>,
/**
 * Aggregate CPU and latency statistics over the entire observation window.
 */
aggregates: AggregateMetrics, };

/**
 * History retained by CPU execution; metrics are identical in both modes.
 */

export type CpuOutputMode = "trace" | "summary";

/**
 * Execution options, separate from workload and scheduling policy configuration.
 */

export type CpuExecutionOptions = { outputMode: CpuOutputMode, };

export type CpuProcessStatus = "notArrived" | "ready" | "running" | "completed";

export type CpuStatus = { "type": "idle" } | { "type": "running", processIndex: number, } | { "type": "contextSwitch" };

/**
 * Indices refer to the successful workload's original process order.
 * Queue metadata is null for not-arrived and completed processes.
 */

export type CpuProcessState = { processIndex: number, state: CpuProcessStatus, remainingTime: number, queueLevel: number | null, remainingBudget: number | null, };

export type CpuState = { cpu: CpuStatus,
/**
 * Exact dispatch order, one queue for non-MLFQ policies; MLFQ highest first.
 */
readyQueues: Array<Array<number>>, processes: Array<CpuProcessState>, };

/**
 * Explicit splice into one ready queue. Apply changes in listed order;
 * positions and inserted process indices are authoritative Rust output.
 */

export type CpuQueueChange = { queueLevel: number, start: number, deleteCount: number, insert: Array<number>, };

/**
 * Apply process replacements by process_index and ready queue splices in order.
 * No policy, timing, or queue-order calculation is needed by consumers.
 */

export type CpuStateChange = { cpu: CpuStatus, processes: Array<CpuProcessState>, readyQueueChanges: Array<CpuQueueChange>, };

/**
 * Initial state precedes all arrivals, including time-zero arrivals. changes[i]
 * is immediately after events[i], preserving same-time event order. Expiration
 * includes requeueing; a following queueLevelChange applies demotion and budget
 * renewal at that boundary. At the lowest level (no level-change event), renewal
 * occurs at expiration. queueDispatch is metadata for dispatch. A boost
 * requeues a running process immediately; its priorityPreemption is metadata.
 */

export type CpuInspection = { initial: CpuState, changes: Array<CpuStateChange>, };

/**
 * Collected chronological events and half-open execution/idle intervals.
 * Empty workloads have empty event/interval arrays and an initial inspection state.
 */

export type CpuTrace = { events: Array<CpuEvent>, intervals: Array<CpuInterval>,
/**
 * None for older traces; new trace executions include authoritative inspection changes.
 */
inspection?: CpuInspection | null, };

/**
 * Completed CPU execution with explicitly optional history.
 * Summary mode serializes `trace` as `null`, even for an empty workload.
 * Both modes retain metrics in original input order and identical aggregates.
 */

export type CpuExecutionResult = { trace: CpuTrace | null, finalTime: number, metrics: Array<ProcessMetrics>, aggregates: AggregateMetrics, };

/**
 * Execution failures; validation always precedes execution support checks.
 */

export type SchedulingExecutionError = { "type": "executionLimitExceeded", } | { "type": "invalidInput", errors: Array<SchedulingValidationError>, } | { "type": "unsupportedAlgorithm", algorithm: SchedulingAlgorithm, } | { "type": "unsupportedPriorityBoost", priorityBoostInterval: number, } | { "type": "unsupportedContextSwitchOverhead", contextSwitchOverhead: number, } | { "type": "timestampOverflow", processId: string, start: number, cpuBurst: number, } | { "type": "contextSwitchOverflow", start: number, contextSwitchOverhead: number, } | { "type": "inconsistentProcessState", processId: string, } | { "type": "invalidAggregateState", } | { "type": "missingTrace", };

/**
 * Algorithm-independent CPU generation settings. Semantic validation is explicit.
 */

export type CpuGenerationConfig = {
/**
 * Integer seed in `[0, MAX_SAFE_INTEGER]`; zero is valid.
 */
seed: number,
/**
 * Number of processes in `[0, 10_000]`; zero returns an empty process list.
 */
processCount: number,
/**
 * Inclusive upper arrival bound in `[0, MAX_SAFE_INTEGER]`.
 */
maxArrivalTime: number,
/**
 * Inclusive lower burst bound in `[1, MAX_SAFE_INTEGER]`.
 */
minCpuBurst: number,
/**
 * Inclusive upper burst bound, at least `min_cpu_burst` and JavaScript-safe.
 */
maxCpuBurst: number, };

/**
 * Generated inputs in generation order, with everything needed to reproduce them.
 */

export type GeneratedCpuWorkload = { config: CpuGenerationConfig, generatorVersion: string,
/**
 * Identifiers are exactly `P1`, `P2`, ...; processes are never arrival-sorted.
 */
processes: Array<ProcessInput>, };

/**
 * Generation configuration constraints, serialized like existing validation codes.
 */

export type CpuGenerationValidationCode = "MustBePositive" | "ExceedsMaxSafeInteger" | "ExceedsProcessLimit" | "InvalidBurstRange";

/**
 * A configuration issue addressed by an RFC 6901 JSON Pointer.
 */

export type CpuGenerationValidationError = { field: string, code: CpuGenerationValidationCode, };

/**
 * Generation fails atomically: no partial process list is returned.
 */

export type CpuGenerationError = { "type": "invalidConfiguration", errors: Array<CpuGenerationValidationError>, } | { "type": "invalidProcesses", errors: Array<SchedulingValidationError>, };

/**
 * Named synthetic CPU-only inputs. No preset models I/O or promises a policy ranking.
 */

export type CpuPreset = "cpuBoundBatch" | "mixedBurstLengths" | "shortJobHeavy" | "longJobHeavy" | "burstyArrivals";

/**
 * Algorithm-independent preset request. Unknown fields and identifiers are rejected
 * during deserialization; call [`Self::validate`] for seed/count constraints.
 */

export type CpuPresetConfig = { preset: CpuPreset,
/**
 * Integer in `[0, MAX_SAFE_INTEGER]`, using the uniform generator's seed rules.
 */
seed: number,
/**
 * Integer in `[0, 10_000]`; zero and partial final groups are supported.
 */
processCount: number, };

/**
 * Materialized processes with the request and both reproduction versions.
 * Processes retain generation order and exact identifiers `P1`, `P2`, ... .
 */

export type GeneratedCpuPreset = { config: CpuPresetConfig, generatorVersion: string, presetVersion: string, processes: Array<ProcessInput>, };

/**
 * Contiguous nonwrapping working sets changing every phase_length references.
 * Background accesses cover the entire universe and may also land in the hot set.
 */

export type MemoryLocalityConfig = { seed: number,
/**
 * Output limit is 100,000 references, independent of simulation performance.
 */
referenceCount: number, pageCount: number, workingSetSize: number,
/**
 * Positive phase duration in references, not CPU time.
 */
phaseLength: number,
/**
 * Branch-selection percentage, not the observed proportion inside the set.
 */
hotAccessPercentage: number, };

export type MemoryLocalityPattern = "localityHeavy";

export type GeneratedMemoryLocality = { config: MemoryLocalityConfig, pattern: MemoryLocalityPattern, generatorVersion: string, references: Array<number>, };

/**
 * Seed-free patterns; uniform generation retains its existing separate interface.
 * Sequential wraps at page_count; repeated preserves duplicates and supplied order.
 */

export type MemoryPatternConfig = { "type": "sequential", referenceCount: number, pageCount: number, startingPage: number, } | { "type": "repeated", referenceCount: number, pattern: Array<number>, };

/**
 * Materialized seed-free pattern with tagged identity and reproducibility metadata.
 */

export type GeneratedMemoryPattern = { config: MemoryPatternConfig, generatorVersion: string, references: Array<number>, };

/**
 * Algorithm- and frame-independent uniform generation settings.
 */

export type MemoryGenerationConfig = {
/**
 * JavaScript-safe unsigned seed, including zero.
 */
seed: number,
/**
 * Zero through 100,000 references, checked before allocation.
 */
referenceCount: number,
/**
 * Positive JavaScript-safe page count; identifiers lie in [0, page_count).
 */
pageCount: number, };

export type GeneratedMemoryWorkload = { config: MemoryGenerationConfig, generatorVersion: string, references: Array<number>, };

export type MemoryGenerationValidationCode = "MustBePositive" | "ExceedsMaxSafeInteger" | "ExceedsReferenceLimit" | "InvalidStartingPage" | "EmptyPattern" | "ExceedsPatternLimit" | "InvalidWorkingSetSize" | "InvalidPercentage";

export type MemoryGenerationValidationError = { field: string, code: MemoryGenerationValidationCode, };

/**
 * Atomic failure: no partial reference string is returned.
 */

export type MemoryGenerationError = { "type": "invalidConfiguration", errors: Array<MemoryGenerationValidationError>, } | { "type": "allocationFailed", };

/**
 * Page replacement policy, serialized as an object such as `{"type":"fifo"}`.
 * All variants reject additional fields and carry no policy-specific options.
 */

export type MemoryAlgorithm = { "type": "fifo", } | { "type": "lru", } | { "type": "optimal", } | { "type": "clock", };

/**
 * Inputs to a page replacement simulation, with reference order preserved.
 */

export type MemoryWorkload = {
/**
 * Replacement policy and its tagged serialization representation.
 */
algorithm: MemoryAlgorithm,
/**
 * Positive number of frames, at most [`MAX_SAFE_INTEGER`].
 * May exceed the number of references or distinct pages. Validation does not
 * allocate these frames; FIFO stores only occupied slots.
 */
frameCount: number,
/**
 * Ordered page identifiers, each between zero and [`MAX_SAFE_INTEGER`], inclusive.
 * Empty lists and repeated identifiers are valid; no sorting or deduplication occurs.
 */
references: Array<number>, };

/**
 * Reasons page replacement inputs are semantically invalid.
 */

export type MemoryValidationCode = "MustBePositive" | "ExceedsMaxSafeInteger";

/**
 * A semantic validation issue, following the CPU input error structure.
 */

export type MemoryValidationError = {
/**
 * RFC 6901 JSON Pointer to the serialized field, including a reference index.
 */
field: string,
/**
 * Machine-readable reason, with a human-readable [`ValidationCode::message`].
 */
code: MemoryValidationCode, };

/**
 * Hit or fault for one reference; a hit never changes FIFO order.
 */

export type ReferenceOutcome = "hit" | "fault";

/**
 * Clock delta: hand positions bracket the reference, cleared slots follow scan
 * order, and the accessed slot ends with its reference bit set.
 */

export type ClockEvent = { handBefore: number, handAfter: number, clearedFrames: Array<number>, referenceBit: boolean, };

/**
 * Clock starts at hand zero with no occupied bits. Bits are indexed by stable
 * occupied frame indices only; unused configured frames consume no storage.
 */

export type ClockState = { hand: number, referenceBits: Array<boolean>, };

/**
 * One compact frame delta, in original reference order, without a frame snapshot.
 * Reference indices are zero-based positions, never elapsed CPU time.
 * On a fault, replace `frame_index` with `page`; on a hit, frames are unchanged.
 */

export type MemoryEvent = { referenceIndex: number, page: number, outcome: ReferenceOutcome, frameIndex: number,
/**
 * `None` serializes as null for hits and faults filling an empty frame.
 */
evictedPage: number | null, clock?: ClockEvent, };

/**
 * An occupied slot with a stable zero-based index. Page zero is an ordinary page.
 */

export type OccupiedFrame = { frameIndex: number, page: number, };

/**
 * Reference counts, not CPU durations. Hits plus faults equals processed references;
 * an eviction counts only a fault replacing an occupied slot. Rates are hits or
 * faults divided by processed references, as fractions in [0, 1], or zero if empty.
 */

export type MemoryMetrics = { processedReferences: number, hits: number, faults: number, evictions: number, hitRate: number, faultRate: number, };

/**
 * Completed FIFO run, with one event per reference and final occupied slots in
 * ascending frame-index order. Empty slots are omitted, so storage never scales
 * with the configured frame count alone. Empty workloads have empty vectors.
 */

export type MemoryRun = { events: Array<MemoryEvent>, finalFrames: Array<OccupiedFrame>, metrics: MemoryMetrics, };

/**
 * Execution options independent of workload configuration.
 */

export type MemoryExecutionOptions = { outputMode: CpuOutputMode, };

/**
 * Memory results in either mode. None serializes as null (omitted history),
 * distinct from Some(empty events) for a collected empty trace.
 */

export type MemoryExecutionResult = { clock?: ClockState, events: Array<MemoryEvent> | null, finalFrames: Array<OccupiedFrame>, metrics: MemoryMetrics, };

/**
 * Structured execution failures; semantic validation precedes policy support checks.
 */

export type MemoryExecutionError = { "type": "executionLimitExceeded", } | { "type": "invalidInput", errors: Array<MemoryValidationError>, } | { "type": "unsupportedAlgorithm", algorithm: MemoryAlgorithm, } | { "type": "arithmeticOverflow", } | { "type": "allocationFailed", } | { "type": "inconsistentFrameState", };

/**
 * Validation outcome. Only valid inputs are returned, with optional values normalized.
 */

export type ValidationResult<T, E> = { "status": "valid", input: T, } | { "status": "invalid", errors: Array<E>, } | { "status": "malformed", error: MalformedInput, };

/**
 * Expected engine failures are data; unexpected traps remain worker failures.
 */

export type CpuRunResult = { "status": "completed", result: CpuExecutionResult, } | { "status": "failed", error: SchedulingExecutionError, } | { "status": "malformed", error: MalformedInput, };

/**
 * Expected memory failures use the same boundary convention as CPU execution.
 */

export type MemoryRunResult = { "status": "completed", result: MemoryExecutionResult, } | { "status": "failed", error: MemoryExecutionError, } | { "status": "malformed", error: MalformedInput, };

/**
 * Atomic generation outcome with the same failure convention as execution.
 */

export type GenerationResult<T, E> = { "status": "completed", result: T, } | { "status": "failed", error: E, } | { "status": "malformed", error: MalformedInput, };

/**
 * Deserialization failure; message is diagnostic text, not a stable error code.
 */

export type MalformedInput = { message: string, };
