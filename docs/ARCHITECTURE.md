# Architecture

KernelLab is a static browser application with a Rust simulation engine. The
engine owns policy decisions and metrics; the interface owns editable inputs,
execution requests, and the position being inspected. Keeping those responsibilities
separate lets the same algorithms run in native tests and benchmarks while the
browser displays their recorded output.

```mermaid
flowchart LR
    UI[React and Zustand] -->|validated drafts and requests| Client[Worker client]
    Client --> Worker[Module worker]
    Worker --> Adapter[WASM adapter]
    Adapter --> Core[Rust core]
    Core -->|events and metrics| Adapter
    Adapter -->|progress and results| Worker
    Worker --> Client
    Client --> UI
    UI -->|saved snapshots| DB[(IndexedDB)]
    DB -->|restore| UI
    UI --> Files[JSON and CSV downloads]
```

## Engine and browser boundary

The [Rust core](../engine/core/src/lib.rs) has no browser dependency. It implements
CPU scheduling, page replacement, validation, workload generation, metrics, and
resumable execution. Native tests cover policy behavior, simultaneous events,
inspection state, output modes, and resource limits. Random generators use a
seeded ChaCha8 implementation instead of a platform random source.

The [WASM adapter](../engine/wasm/src/lib.rs) converts JavaScript values into typed
Rust inputs using `serde-wasm-bindgen`, calls the core, and serializes results.
Malformed shapes, invalid model inputs, and execution-limit failures are distinct
outcomes. Integer inputs and computed times must fit JavaScript's safe-integer
range. Browser budgets are enforced here; native entry points can have different
limits. A workload valid for the model is not necessarily small enough to execute
within a browser budget.

[Type generation](../engine/typegen/src/main.rs) derives shared TypeScript data
contracts from Rust definitions using `ts-rs`. These checked-in declarations are
separate from the JavaScript glue, WASM binary, and binding declarations generated
by `wasm-pack`. `types:check` detects shared-contract drift; the WASM build also
type-checks the adapter's binding declarations against representative calls.
TypeScript alone cannot validate downloaded or persisted data at runtime.

## Execution, progress, and cancellation

Each [worker client](../web/src/validation/client.ts) owns a module worker and
correlates replies with request IDs. Screens create clients lazily and dispose
them on unmount. This is not a shared worker pool. Within a
[worker](../web/src/validation/validation.worker.ts), executions are serialized:
one active job and at most three waiting jobs. The client also bounds pending
requests at eight.

The worker advances an owned [engine session](../engine/core/src/session.rs) in
chunks of up to 256 cooperative work units, yielding through a timer task between
chunks. This lets the worker receive cancellation and other messages rather than
blocking until an entire simulation finishes. Progress is sent at phase changes,
completion, or roughly 50 ms intervals. Counts describe processed items, not a
reliable percentage of remaining work or wall-clock completion estimate.

Cancellation disposes the matching session and queued executions. The client
waits for acknowledgement and terminates the worker if it cannot confirm disposal
within 500 ms. Comparison/job identities and store generation guards prevent late
replies from overwriting a newer run. Initialization, serialization, and message
transfer are not all cooperatively interruptible; chunking is not a hard latency
guarantee. The UI distinguishes cancellation from successful completion and retains
already completed comparison rows.

Browser sessions cap cooperative work at 1,000,000 units. Additional CPU and memory
budgets cap policy processing and retained output at 100,000 units/records each;
these counters account for different kinds of work, not just input length. CPU
inputs are capped at 10,000 processes and 64 MLFQ levels. Allocation, processing,
and display caps serve different purposes and do not establish supported runtime
or memory consumption on every device.

## State and visualization

React mounts the screens and [Zustand stores](../web/src/cpu/store.ts) own draft
strings, validation errors, captured run configurations, results, and playback
state. Native disclosures keep advanced settings and detailed results mounted
while reducing the initial interface; validation failures reveal hidden fields.
The [experiment store](../web/src/experiments/store.ts) captures the shared
workload and per-policy inputs before running jobs sequentially. Draft edits
invalidate results that no longer match the configuration. Navigating away
abandons active work and releases screen-owned state; persistence is explicit.

Learn Mode requests **trace output**. Rust returns ordered CPU events, execution,
idle and switching intervals, and initial inspection state plus changes. The
[CPU state projection](../web/src/cpu/inspection-state.ts) applies explicit process
replacements and queue splices; it does not reimplement dispatch or derive queues
from arrival times. Memory inspection similarly applies recorded frame changes
and Clock bit/hand deltas. Explanations refer to the selected engine event.

Playback changes a boundary into that completed history. Moving backward replays
the recorded changes to the requested boundary; it does not rerun the policy or
reverse a running simulation. CPU playback advances a presentation clock by one simulated tick per second at
1×, applying all recorded events up to that tick in their original order. The
timeline marker can move between events; the inspector continues to show the
selected recorded boundary. Manual stepping retains individual same-time events.
Memory playback advances one reference every 1.5 seconds at 1×. Both pause when
the page is hidden. Completed-run
metrics remain unchanged as the user steps through intermediate state.

The frontend limits CPU timeline/inspection rendering to 1,000 events, intervals,
processes, or queues as applicable. Memory inspection pages references and frames
using sparse projections rather than storing a full frame snapshot per access.
These choices bound rendering work but do not eliminate the cost of retaining or
replaying a trace.

## Trace and summary execution

Both output modes use the same policy semantics and engine metric calculations.
Trace retains history for learning and inspection. **Summary output**, used for
comparisons and sweeps, omits event history while preserving final metrics. It
reduces result retention and transfer costs; it is not a shortcut that estimates
an algorithm's answer. Core tests compare metrics between modes. Trace-specific
output limits can reject a run whose summary would fit.

CPU metrics include per-process completion, turnaround, waiting, and response
time, plus aggregate distributions, utilization, switching cost, and throughput.
Memory metrics count hits, faults, evictions, and rates. Experiment charts consume
these engine results. Failed, cancelled, and unexecuted sweep jobs remain missing
data rather than fabricated zero values. Sweeps are bounded to 32 parameter values
and 100 jobs before execution; a comparison selects at most five algorithms.

## Reproducible workloads

[CPU generators](../engine/core/src/workloads.rs) and
[memory generators](../engine/core/src/workloads/memory.rs) return materialized
inputs and generator metadata. Random workloads are determined by their seed,
configuration, and generator version. Sequential and repeated memory patterns are
deterministic without a seed. Presets also record their preset version.

A comparison or sweep uses one captured process list or reference sequence across
all jobs, varying only the selected policy or parameter. Changing generator fields
invalidates the materialized input until it is generated again. Keeping exact
input order matters for tie-breaking and reference behavior.

Saved records and JSON exports retain exact inputs as well as available generation
metadata, so restoration does not depend on regenerating the workload. The worker
does not expose an engine build identifier: `engineVersion` is currently `null`.
Generator versioning therefore supports workload reproduction but does not promise
identical results across arbitrary future engine changes.

## Local records and exports

The [IndexedDB adapter](../web/src/saved/storage.ts) uses the
`kernellab-experiments` database, schema version 1, with an `experiments` store.
[Records](../web/src/saved/records.ts) have format version 1 and include a name,
timestamps, configuration, input snapshot, row statuses, and aggregate results.
They do not contain playback traces. Saving uses an insert operation rather than
silently overwriting an existing ID. Storage quota, availability, corrupt-record,
and unsupported-version failures are reported without clearing the database.

[Restoration](../web/src/saved/restore.ts) checks the record structure, rebuilds
configuration through current parsers, and validates captured inputs through the
current engine. Opening a record restores results without automatically rerunning
or regenerating it. Users can change configuration and explicitly run again.

[JSON export](../web/src/exports/serialize.ts) records the shared workload once,
per-job settings and results, status, generation metadata, and export-format
version. CSV is a flat row per job with units in column names, empty cells for
unavailable metrics, proper quoting, and protection for spreadsheet-formula text.
Exporting downloads a file; there is no import or synchronization service.
IndexedDB is origin-local browser storage, subject to browser eviction and user
clearing, not a durable backup.

## Static delivery and time

[Vite](../web/vite.config.ts) bundles the React application, workers, WASM, and
self-hosted fonts. The build writes `web/dist/`; its contents can be served by an
ordinary static host. Worker URLs are created relative to their source modules,
and the WASM glue resolves its binary relative to its emitted module. Building
with Vite's `--base` aligns those asset URLs with a path prefix. Hash navigation
keeps routes inside the same HTML document. The
[static-hosting tests](../web/tests/static/production.spec.ts) exercise fresh root
and prefixed builds without SPA rewrites or backend endpoints.

CPU ticks are model units, not milliseconds. Waiting and switching costs advance
simulated time; memory references specify access order without elapsed-access
costs. Playback speed only controls how quickly events are displayed.

Native Criterion benchmarks measure native engine execution, while the
[browser benchmark harness](../web/benchmarks/run.ts) measures request-to-result
wall-clock time through the worker client, including transfer, validation, setup,
cooperative yields, execution, and result serialization. Browser initialization
and generation are accounted for separately. Neither measurement is interchangeable
with the simulated policy metrics. Benchmark outcomes depend on workload, policy,
output mode, environment, and limits; generation caps and a successful individual
run do not establish general performance guarantees.

The model remains intentionally small: one CPU core, one CPU burst per process,
no I/O or blocking, and page replacement over explicit references. Optimal page
replacement assumes future knowledge. KernelLab explains these models; it does
not emulate a complete kernel or inspect the host operating system.
