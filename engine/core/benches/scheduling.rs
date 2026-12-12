//! Native implementation runtime, not simulated scheduling time. Fixed inputs:
//! seed 42; mixed CPU burst lengths and bursty arrivals; counts 100 and 1,000;
//! overhead 1 tick; RR quantum 4; MLFQ quantums [2, 4, 8] with boosts every 100 ticks.
//! The harness prints preset/generator versions. Set KERNELLAB_BENCH_10000=1 to
//! additionally include 10,000-process summary cases; they are excluded by default.
//!
//! All workloads are materialized and correctness checks finish before any timing.
//! Algorithm comparisons clone the same materialized processes outside timing.
//! Paired FCFS/RR cases use the same 100-process mixed workload, with identical
//! final time, per-process metrics, and aggregates checked outside timing.
//!
//! Each timed iteration includes the public execute_cpu call (including validation,
//! scheduler setup, execution, metrics and optional trace allocation) and result
//! destruction. Generation, input cloning and correctness assertions are excluded.
//! Criterion provides warm-up, repeated samples and statistical reports under the
//! ignored target/criterion directory. --test executes cases without timing reports.

use std::hint::black_box;

use criterion::{Criterion, criterion_group, criterion_main};
use kernellab_core::scheduling::{
    Algorithm, CpuEvent, CpuExecutionOptions, CpuExecutionResult, CpuOutputMode, CpuWorkload,
    execute_cpu,
};
use kernellab_core::workloads::{CpuPreset, CpuPresetConfig, generate_cpu_preset};

const SEED: u64 = 42;
const OVERHEAD: u64 = 1;
const LARGE_CASES_ENV: &str = "KERNELLAB_BENCH_10000";

struct Case {
    id: String,
    workload: CpuWorkload,
    options: CpuExecutionOptions,
}

fn verify(case: &Case) -> CpuExecutionResult {
    let run = execute_cpu(&case.workload, case.options).expect("Benchmark preflight must complete");
    assert_eq!(
        run.metrics.len(),
        case.workload.processes.len(),
        "{}",
        case.id
    );
    assert_eq!(
        run.aggregates.completed_processes,
        case.workload.processes.len() as u64,
        "{}",
        case.id
    );
    for (process, metric) in case.workload.processes.iter().zip(&run.metrics) {
        assert_eq!(metric.process_id, process.id, "{}", case.id);
        assert!(
            metric.completion_time >= process.arrival_time + process.cpu_burst,
            "{}",
            case.id
        );
        assert!(metric.completion_time <= run.final_time, "{}", case.id);
    }
    match case.options.output_mode {
        CpuOutputMode::Trace => {
            let trace = run.trace.as_ref().expect("Trace must be collected");
            assert_eq!(
                trace
                    .events
                    .iter()
                    .filter(|event| matches!(event, CpuEvent::Completion { .. }))
                    .count(),
                case.workload.processes.len(),
                "{}",
                case.id
            );
        }
        CpuOutputMode::Summary => assert!(run.trace.is_none(), "{}", case.id),
    }
    run
}

fn cases(include_large: bool) -> Vec<Case> {
    let counts: &[u64] = if include_large {
        &[100, 1_000, 10_000]
    } else {
        &[100, 1_000]
    };
    let mut cases = Vec::new();
    for (preset_name, preset) in [
        ("mixedBurstLengths", CpuPreset::MixedBurstLengths),
        ("burstyArrivals", CpuPreset::BurstyArrivals),
    ] {
        for &count in counts {
            let generated = generate_cpu_preset(&CpuPresetConfig {
                preset,
                seed: SEED,
                process_count: count,
            })
            .expect("Fixed benchmark workload must be valid");
            eprintln!(
                "Workload: preset={preset_name} count={count} seed={SEED} generator={} presetVersion={}",
                generated.generator_version, generated.preset_version
            );
            for (policy_name, algorithm) in [
                ("fcfs", Algorithm::Fcfs {}),
                ("sjf", Algorithm::Sjf {}),
                ("srtf", Algorithm::Srtf {}),
                ("roundRobin-q4", Algorithm::RoundRobin { time_quantum: 4 }),
                (
                    "mlfq-q2_4_8-boost100",
                    Algorithm::Mlfq {
                        time_quantums: vec![2, 4, 8],
                        priority_boost_interval: Some(100),
                    },
                ),
            ] {
                let summary = Case {
                    id: format!(
                        "cpu_scheduling/{policy_name}/{preset_name}/n={count}/summary/overhead={OVERHEAD}"
                    ),
                    workload: CpuWorkload {
                        processes: generated.processes.clone(),
                        algorithm,
                        context_switch_overhead: OVERHEAD,
                    },
                    options: CpuExecutionOptions {
                        output_mode: CpuOutputMode::Summary,
                    },
                };
                let summary_run = verify(&summary);
                if preset == CpuPreset::MixedBurstLengths
                    && count == 100
                    && matches!(
                        summary.workload.algorithm,
                        Algorithm::Fcfs {} | Algorithm::RoundRobin { .. }
                    )
                {
                    let trace = Case {
                        id: format!(
                            "cpu_scheduling/{policy_name}/{preset_name}/n={count}/trace/overhead={OVERHEAD}"
                        ),
                        workload: summary.workload.clone(),
                        options: CpuExecutionOptions {
                            output_mode: CpuOutputMode::Trace,
                        },
                    };
                    let trace_run = verify(&trace);
                    assert_eq!(trace_run.final_time, summary_run.final_time);
                    assert_eq!(trace_run.metrics, summary_run.metrics);
                    assert_eq!(trace_run.aggregates, summary_run.aggregates);
                    cases.push(trace);
                }
                cases.push(summary);
            }
        }
    }
    cases
}

fn scheduling(criterion: &mut Criterion) {
    let include_large = match std::env::var(LARGE_CASES_ENV) {
        Err(std::env::VarError::NotPresent) => false,
        Ok(value) if value == "1" => true,
        Ok(value) if value == "0" => false,
        _ => panic!("{LARGE_CASES_ENV} must be unset, 0, or 1"),
    };
    eprintln!(
        "Native execution includes validation, metrics and result destruction; overhead={OVERHEAD}, RR quantum=4, MLFQ quantums=[2,4,8] boost=100; {LARGE_CASES_ENV}={}",
        u8::from(include_large)
    );
    let cases = cases(include_large);
    assert_eq!(cases.len(), if include_large { 32 } else { 22 });
    eprintln!(
        "Preflight passed for {} cases before timing (trace/summary pairs agree).",
        cases.len()
    );
    for case in cases {
        criterion.bench_function(&case.id, |bencher| {
            bencher.iter(|| {
                black_box(
                    execute_cpu(black_box(&case.workload), black_box(case.options))
                        .expect("Preflight-validated benchmark execution must succeed"),
                )
            });
        });
    }
}

criterion_group! {
    name = benches;
    config = Criterion::default().output_directory(
        &std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../target/criterion")
    );
    targets = scheduling
}
criterion_main!(benches);
