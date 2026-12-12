//! Native implementation runtime, not simulated page fault metrics. Seed 42,
//! page count 256; locality uses working set 16, phase length 500 references,
//! hot branch 90%. Generator versions and complete configurations print below.
//! Generation, cloning, and preflight checks precede timing. Timed public API
//! calls include validation, policy setup (including Optimal future preprocessing),
//! metrics, optional trace collection, and result destruction. Reports stay under
//! ignored target/criterion. --test checks execution, not performance.
//! Set KERNELLAB_BENCH_100000=1 for additional 100,000-reference summary cases
//! at 64 frames; unset or 0 excludes them. This is no simulation support claim.
use criterion::{Criterion, criterion_group, criterion_main};
use kernellab_core::{memory::*, workloads::*};
use std::hint::black_box;
struct Case {
    id: String,
    workload: MemoryWorkload,
    options: MemoryExecutionOptions,
}
fn verify(case: &Case) -> MemoryExecutionResult {
    let result =
        execute_memory(&case.workload, case.options).expect("Benchmark preflight must succeed");
    assert_eq!(
        result.metrics.hits + result.metrics.faults,
        case.workload.references.len() as u64,
        "{}",
        case.id
    );
    assert!(
        result.final_frames.len() as u64 <= case.workload.frame_count,
        "{}",
        case.id
    );
    match case.options.output_mode {
        MemoryOutputMode::Trace => assert_eq!(
            result.events.as_ref().unwrap().len(),
            case.workload.references.len()
        ),
        MemoryOutputMode::Summary => assert!(result.events.is_none()),
    }
    result
}
fn cases(large: bool) -> Vec<Case> {
    let mut cases = Vec::new();
    let counts: &[u64] = if large {
        &[1000, 10000, 100000]
    } else {
        &[1000, 10000]
    };
    for pattern in ["uniform", "localityHeavy"] {
        for &count in counts {
            let references = if pattern == "uniform" {
                let config = MemoryGenerationConfig {
                    seed: 42,
                    reference_count: count,
                    page_count: 256,
                };
                let result = generate_memory(&config).unwrap();
                eprintln!(
                    "Workload: {pattern} config={config:?} generator={}",
                    result.generator_version
                );
                result.references
            } else {
                let config = MemoryLocalityConfig {
                    seed: 42,
                    reference_count: count,
                    page_count: 256,
                    working_set_size: 16,
                    phase_length: 500,
                    hot_access_percentage: 90,
                };
                let result = generate_memory_locality(&config).unwrap();
                eprintln!(
                    "Workload: {pattern} config={config:?} generator={}",
                    result.generator_version
                );
                result.references
            };
            let frames: &[u64] = if count == 100000 { &[64] } else { &[16, 64] };
            for &frame_count in frames {
                for (name, algorithm) in [
                    ("fifo", Algorithm::Fifo {}),
                    ("lru", Algorithm::Lru {}),
                    ("optimal", Algorithm::Optimal {}),
                    ("clock", Algorithm::Clock {}),
                ] {
                    let summary = Case {
                        id: format!(
                            "memory/{name}/{pattern}/n={count}/frames={frame_count}/summary"
                        ),
                        workload: MemoryWorkload {
                            algorithm,
                            frame_count,
                            references: references.clone(),
                        },
                        options: MemoryExecutionOptions {
                            output_mode: MemoryOutputMode::Summary,
                        },
                    };
                    let summary_result = verify(&summary);
                    if pattern == "uniform" && count == 1000 && frame_count == 16 {
                        let trace = Case {
                            id: format!(
                                "memory/{name}/{pattern}/n={count}/frames={frame_count}/trace"
                            ),
                            workload: summary.workload.clone(),
                            options: MemoryExecutionOptions {
                                output_mode: MemoryOutputMode::Trace,
                            },
                        };
                        let trace_result = verify(&trace);
                        assert_eq!(trace_result.metrics, summary_result.metrics);
                        assert_eq!(trace_result.final_frames, summary_result.final_frames);
                        assert_eq!(trace_result.clock, summary_result.clock);
                        cases.push(trace);
                    }
                    cases.push(summary);
                }
            }
        }
    }
    cases
}
fn memory(criterion: &mut Criterion) {
    let large = match std::env::var("KERNELLAB_BENCH_100000") {
        Err(std::env::VarError::NotPresent) => false,
        Ok(value) if value == "0" => false,
        Ok(value) if value == "1" => true,
        _ => panic!("KERNELLAB_BENCH_100000 must be unset, 0, or 1"),
    };
    let cases = cases(large);
    assert_eq!(cases.len(), if large { 44 } else { 36 });
    eprintln!(
        "Preflight passed for {} cases; native public execution and result destruction timed, generation and checks excluded.",
        cases.len()
    );
    for case in cases {
        criterion.bench_function(&case.id, |b| {
            b.iter(|| {
                black_box(
                    execute_memory(black_box(&case.workload), black_box(case.options))
                        .expect("Preflight-validated execution must succeed"),
                )
            })
        });
    }
}
criterion_group! {name=benches; config=Criterion::default().output_directory(&std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../target/criterion")); targets=memory}
criterion_main!(benches);
