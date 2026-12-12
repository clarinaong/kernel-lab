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
