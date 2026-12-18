# KernelLab

KernelLab is an interactive operating systems lab for students, instructors, and
anyone exploring how CPU scheduling and page replacement decisions affect a
workload. Configure a small example, inspect each decision, or compare policies
against the same generated input. Simulations run locally in your browser.

[Live demo](https://kernel-lab-playground.vercel.app/)

## Explore the lab

**CPU Scheduling** supports FCFS, SJF, SRTF, Round Robin, and Multilevel Feedback
Queue (MLFQ). Set process arrivals and CPU bursts, context-switch overhead, and
policy settings such as time slices and optional MLFQ priority boosts.

**Page Replacement** supports FIFO, LRU, Optimal, and Clock. Supply a reference
string and frame count to inspect hits, faults, evictions, and frame contents.
Optimal uses future references as an offline baseline.

In **Learn Mode**, edit **Simulation inputs** directly. To start from a preset, open
**Examples (optional)** and choose **Apply to inputs** to fill that same editor. Choose **Run simulation**, then **Next event** or **Next
reference** to begin stepping. Advanced settings hold switching overhead and MLFQ
tuning. Step backward or forward, jump to a recorded
boundary, or play the trace at an adjustable speed. The CPU timeline, queues,
process states, and explanations follow engine events; memory inspection follows
recorded page accesses, including Clock's hand and reference bits. Completed-run
totals stay visible; additional metrics are available under **Detailed run metrics**
and always describe the full
run, regardless of the inspected position. **Process state details** reveals the
CPU state table. At 1× speed, CPU playback advances one simulated tick per second, applying all
recorded events reached by that time. Next event still inspects individual
decisions, including those at the same tick. Memory playback advances one
reference every 1.5 seconds. In memory inspection, compact reference tiles select
the recorded decision and highlight its accessed frame. Open **Counts at inspected
position** for cumulative counts through that reference, or **Clock scan details**
for recorded second chances. These differ from the completed-run totals. Up to 100 references and up to 100 frames appear together in a
wrapping grid. Larger frame counts use bounded groups to keep the interface responsive.

![CPU Learn Mode showing the FCFS timeline, event selection, ready queue, and process states](docs/images/cpu-learn-inspection.png)

_FCFS with arrivals at 0, 1, and 2 ticks and bursts of 5, 2, and 1 ticks. At event
3, P1 is running and P2 has joined the ready queue._

In **Experiments**, select multiple algorithms and compare them on one shared
manual or generated workload. Seeded CPU generators include uniform workloads
and presets for batch, mixed-length, short-job-heavy, long-job-heavy, and bursty
arrivals. Memory generators offer uniform, sequential, repeated, and locality-heavy
patterns. Generate once, then compare the materialized input.

Open **Parameter sweeps** to vary context-switch overhead, Round Robin quantum, or frame count
and plot the available results. Generator tuning is available under **Advanced
generator settings**. Failed or cancelled jobs remain visible rather
than becoming zero-valued measurements. Save finished or incomplete terminal
experiments locally, reopen their captured inputs and results, or download JSON
and CSV. JSON includes the exact workload and settings; CSV contains one row per
algorithm job. There is no file-import interface.

![Experiment Mode showing FCFS and SJF comparison results and a mean waiting-time chart](docs/images/cpu-experiment-comparison.png)

_Three simultaneous jobs with bursts of 12, 1, and 1 ticks, with no switching
overhead. Mean waiting time is 8.33 ticks for FCFS and 1 tick for SJF in this
example; this does not establish a universally better policy._

## Run locally

Prerequisites:

- Node.js **24.23.0** and npm **12.2.3**, as pinned in `.nvmrc` and `package.json`.
- Rust installed through rustup. `rust-toolchain.toml` selects **1.99.0**, rustfmt,
  Clippy, and the `wasm32-unknown-unknown` target.
- A native linker/build toolchain for Rust dependencies (for example, Xcode
  Command Line Tools on macOS or a C compiler toolchain on Linux).
- A modern browser supporting WebAssembly, module workers, and IndexedDB.

From the repository root:

```sh
npm ci
rustup show
npm run dev
```

Open <http://localhost:5173/>. The development command builds Rust to WebAssembly
before starting Vite. The pinned `wasm-pack` is installed by npm; the first build
may download Rust dependencies and matching binding tools. Rust changes require
rebuilding WASM and reloading the page; they do not use React's hot reload.

## Production build

```sh
npm run build
npm run preview
```

The build regenerates WASM, checks TypeScript, and writes static assets to
`web/dist/`. Preview serves that output at <http://localhost:4173/>; it is a local
verification server. The deployed app needs no backend, account, or database
service. Rust runs in browser workers, while React renders the interface.

For hosting under a path prefix, pass the base directly to the web workspace:

```sh
npm run build --workspace web -- --base /kernel-lab/
npm run preview --workspace web -- --base /kernel-lab/
```

Open <http://localhost:4173/kernel-lab/> for that preview. Serve the output under
the same prefix with correct JavaScript and WASM MIME types. Routes use URL hashes,
so application navigation does not require an HTML fallback. Rebuild with the
root command when returning to root hosting.

## Deploy on Vercel

Import the repository as one **Vite** application with root directory **`.`**,
not as multiple Services for `engine/typegen` and `web`. Select **Node.js 24.x**
in Build and Deployment settings. Vercel manages Node minor and patch updates;
the local/CI pin remains 24.23.0. The build logs the actual Node version.

The root `vercel.json` supplies these settings:

| Setting          | Value                                   |
| ---------------- | --------------------------------------- |
| Framework preset | Vite                                    |
| Install command  | `node scripts/vercel-build.mjs install` |
| Build command    | `node scripts/vercel-build.mjs build`   |
| Output directory | `web/dist`                              |

The install step uses the pinned npm release and `npm ci` with development
dependencies. The build step provisions rustup if missing, installs the toolchain
and WASM target from `rust-toolchain.toml`, and explicitly installs the pinned
wasm-pack binary even when npm skipped its postinstall. The existing web prebuild
then generates WASM before TypeScript and Vite build with base `/`. wasm-pack
manages the wasm-bindgen CLI matching `Cargo.lock`; no separate CLI is needed.

No application environment variables, backend services, or catch-all rewrites
are required. Only `web/dist/` is published. Root directory and Node major are
dashboard selections. Commit and push the configuration before deploying from
the connected Git repository.

## Verify and benchmark

```sh
npm run check:rust
npm run types:check
npm run lint
npm run format:check
npm run typecheck
npm test
npm exec --workspace web -- playwright install chromium
npm run test:browser
npm run test:static
```

The browser suite builds the production app and exercises real workers and WASM.
Static-hosting checks build fresh copies and serve both `/` and `/kernel-lab/`
without application-server routing. On Linux, Playwright may also need system
libraries; use `playwright install --with-deps chromium` in an appropriate setup.
The separate `npm run test:wasm` suite requires Chrome and a matching ChromeDriver;
set `CHROMEDRIVER` to its executable when it is not discovered automatically.

For native engine benchmarks and browser execution measurements:

```sh
npm run bench:scheduling
npm run bench:memory
npm run bench:browser
```

Use `bench:scheduling:smoke`, `bench:memory:smoke`, or `bench:browser:smoke` for
short checks. Browser measurements require Playwright Chromium and write results
under ignored `target/browser-benchmarks/`. They measure browser execution costs,
not simulated CPU ticks. No timing or capacity guarantee is implied by a benchmark
command.

## Model and storage limits

- The CPU model has **one core and one CPU burst per process**. It does not model
  I/O, blocking, multicore scheduling, or control the host operating system.
  Memory simulation models a page-reference sequence rather than a full virtual
  memory system or disk-access timing.
- Simulated ticks, utilization, and throughput describe the configured model.
  Playback speed is presentation speed; it does not measure engine runtime.
- Saved experiments live in this browser's IndexedDB for this origin. They are
  not synced or backed up; clearing site data or changing origin can make them
  unavailable. Export important results. Unsaved lab state resets on navigation.
- Generation allows up to **10,000 processes** or **100,000 page references**;
  these are allocation caps. Browser runs also have work and retained-output
  budgets, so workloads within these caps can still reach an execution limit.
  Completion depends on the workload, policy, and device. CPU trace visualization
  and inspection have a separate 1,000-entry display limit.

See [the architecture](docs/ARCHITECTURE.md) for engine boundaries, reproducibility,
execution limits, persistence, and the distinction between simulated and actual
time.
