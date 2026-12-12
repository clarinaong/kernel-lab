// Generated file; do not edit manually.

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
 */

export type CpuEvent = { "type": "arrival", processId: string, time: number, } | { "type": "dispatch", processId: string, time: number, } | { "type": "completion", processId: string, time: number, };

/**
 * A nonempty half-open CPU interval `[start, end)`.
 */

export type CpuInterval = { "type": "execution", processId: string, start: number, end: number, } | { "type": "idle", start: number, end: number, };

/**
 * Per-process metrics for CPU-only, zero-overhead FCFS, in integer simulated ticks.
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
 * A completed run, with chronological events and contiguous CPU intervals from zero.
 * An empty workload has no events, intervals, or metrics and a final time of zero.
 */

export type CpuRun = { events: Array<CpuEvent>, intervals: Array<CpuInterval>, finalTime: number,
/**
 * One metrics record per process, in original workload input order.
 */
metrics: Array<ProcessMetrics>, };

/**
 * Execution failures; validation always precedes execution support checks.
 */

export type SchedulingExecutionError = { "type": "invalidInput", errors: Array<SchedulingValidationError>, } | { "type": "unsupportedAlgorithm", algorithm: SchedulingAlgorithm, } | { "type": "unsupportedContextSwitchOverhead", contextSwitchOverhead: number, } | { "type": "timestampOverflow", processId: string, start: number, cpuBurst: number, } | { "type": "inconsistentProcessState", processId: string, };

/**
 * Page replacement policy, serialized as an object such as `{"type":"fifo"}`.
 * All variants reject additional fields and carry no policy-specific options.
 */

export type MemoryAlgorithm = { "type": "fifo", } | { "type": "lru", } | { "type": "optimal", } | { "type": "clock", };

/**
 * Inputs to a future page replacement simulation, with reference order preserved.
 */

export type MemoryWorkload = {
/**
 * Replacement policy and its tagged serialization representation.
 */
algorithm: MemoryAlgorithm,
/**
 * Positive number of frames, at most [`MAX_SAFE_INTEGER`].
 * May exceed the number of references or distinct pages. Validation does not
 * allocate these frames; execution resource limits will be defined separately.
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
 * Validation outcome. Only valid inputs are returned, with optional values normalized.
 */

export type ValidationResult<T, E> = { "status": "valid", input: T, } | { "status": "invalid", errors: Array<E>, } | { "status": "malformed", error: MalformedInput, };

/**
 * Deserialization failure; message is diagnostic text, not a stable error code.
 */

export type MalformedInput = { message: string, };
