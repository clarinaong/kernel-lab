use kernellab_core::scheduling::{
    Algorithm, CpuExecutionOptions, CpuOutputMode, CpuWorkload, MAX_SAFE_INTEGER, ProcessInput,
    execute_cpu,
};
use kernellab_core::workloads::{
    CPU_GENERATOR_VERSION, CPU_PRESET_VERSION, CpuGenerationConfig, CpuGenerationError,
    CpuGenerationValidationCode, CpuGenerationValidationError, CpuPreset, CpuPresetConfig,
    GeneratedCpuPreset, MAX_GENERATED_PROCESSES, generate_cpu, generate_cpu_preset,
};
use serde_json::json;

const PRESETS: [CpuPreset; 5] = [
    CpuPreset::CpuBoundBatch,
    CpuPreset::MixedBurstLengths,
    CpuPreset::ShortJobHeavy,
    CpuPreset::LongJobHeavy,
    CpuPreset::BurstyArrivals,
];

fn config(preset: CpuPreset) -> CpuPresetConfig {
    CpuPresetConfig {
        preset,
        seed: 42,
        process_count: 7,
    }
}

fn golden(preset: CpuPreset, expected: &[(u64, u64)]) {
    let input = config(preset);
    let before = input.clone();
    let run = generate_cpu_preset(&input).unwrap();
    assert_eq!(run.config, input);
    assert_eq!(run.generator_version, "cpu-chacha8-v1");
    assert_eq!(run.preset_version, "cpu-presets-v1");
    assert_eq!(
        run.processes,
        expected
            .iter()
            .enumerate()
            .map(|(index, &(arrival_time, cpu_burst))| ProcessInput {
                id: format!("P{}", index + 1),
                arrival_time,
                cpu_burst,
            })
            .collect::<Vec<_>>()
    );
    assert_eq!(generate_cpu_preset(&input).unwrap(), run);
    assert_eq!(input, before);
    assert_eq!(
        serde_json::from_value::<GeneratedCpuPreset>(serde_json::to_value(&run).unwrap()).unwrap(),
        run
    );
}

#[test]
fn cpu_bound_batch_golden_output() {
    golden(
        CpuPreset::CpuBoundBatch,
        &[
            (0, 80),
            (0, 71),
            (0, 29),
            (0, 56),
            (0, 95),
            (0, 64),
            (0, 56),
        ],
    );
}

#[test]
fn mixed_burst_lengths_golden_output() {
    golden(
        CpuPreset::MixedBurstLengths,
        &[
            (87, 100),
            (1, 3),
            (86, 46),
            (75, 34),
            (28, 95),
            (58, 16),
            (26, 56),
        ],
    );
}

#[test]
fn short_job_heavy_golden_output_includes_both_selector_branches() {
    golden(
        CpuPreset::ShortJobHeavy,
        &[
            (87, 70),
            (98, 1),
            (75, 5),
            (81, 1),
            (26, 3),
            (70, 1),
            (19, 1),
        ],
    );
}

#[test]
fn long_job_heavy_golden_output_includes_both_selector_branches() {
    golden(
        CpuPreset::LongJobHeavy,
        &[
            (87, 3),
            (98, 29),
            (75, 69),
            (81, 64),
            (26, 21),
            (70, 63),
            (19, 84),
        ],
    );
}

#[test]
fn bursty_arrivals_golden_output_includes_a_partial_final_group() {
    golden(
        CpuPreset::BurstyArrivals,
        &[
            (2, 20),
            (2, 3),
            (0, 6),
            (2, 14),
            (1, 15),
            (21, 16),
            (22, 16),
        ],
    );
}

#[test]
fn all_presets_accept_zero_seed_and_empty_process_lists() {
    for preset in PRESETS {
        let input = CpuPresetConfig {
            seed: 0,
            process_count: 0,
            ..config(preset)
        };
        let run = generate_cpu_preset(&input).unwrap();
        assert_eq!(run.config, input);
        assert_eq!(run.generator_version, CPU_GENERATOR_VERSION);
        assert_eq!(run.preset_version, CPU_PRESET_VERSION);
        assert!(run.processes.is_empty());
        let input = CpuPresetConfig {
            process_count: 1,
            ..input
        };
        assert_eq!(generate_cpu_preset(&input).unwrap().processes[0].id, "P1");
    }
}

#[test]
fn bounds_grouping_and_identifiers_hold_at_the_process_limit() {
    for preset in PRESETS {
        let run = generate_cpu_preset(&CpuPresetConfig {
            seed: MAX_SAFE_INTEGER,
            process_count: MAX_GENERATED_PROCESSES,
            ..config(preset)
        })
        .unwrap();
        assert_eq!(run.processes.len(), 10_000);
        for (index, process) in run.processes.iter().enumerate() {
            assert_eq!(process.id, format!("P{}", index + 1));
            match preset {
                CpuPreset::CpuBoundBatch => {
                    assert_eq!(process.arrival_time, 0);
                    assert!((20..=100).contains(&process.cpu_burst));
                }
                CpuPreset::MixedBurstLengths => {
                    assert!(process.arrival_time <= 100);
                    assert!((1..=100).contains(&process.cpu_burst));
                }
                CpuPreset::ShortJobHeavy | CpuPreset::LongJobHeavy => {
                    assert!(process.arrival_time <= 100);
                    assert!(
                        (1..=5).contains(&process.cpu_burst)
                            || (20..=100).contains(&process.cpu_burst)
                    );
                }
                CpuPreset::BurstyArrivals => {
                    let base = (index as u64 / 5) * 20;
                    assert!((base..=base + 2).contains(&process.arrival_time));
                    assert!((1..=20).contains(&process.cpu_burst));
                }
            }
        }
        let input = CpuWorkload {
            processes: run.processes,
            algorithm: Algorithm::Fcfs {},
            context_switch_overhead: 0,
        };
        assert_eq!(input.validate(), Ok(()));
    }
}

#[test]
fn non_mixture_presets_share_uniform_draws_without_sorting() {
    for (preset, arrival, min, max) in [
        (CpuPreset::CpuBoundBatch, 0, 20, 100),
        (CpuPreset::MixedBurstLengths, 100, 1, 100),
        (CpuPreset::BurstyArrivals, 2, 1, 20),
    ] {
        let request = config(preset);
        let mut uniform = generate_cpu(&CpuGenerationConfig {
            seed: request.seed,
            process_count: request.process_count,
            max_arrival_time: arrival,
            min_cpu_burst: min,
            max_cpu_burst: max,
        })
        .unwrap();
        if preset == CpuPreset::BurstyArrivals {
            for (index, process) in uniform.processes.iter_mut().enumerate() {
                process.arrival_time += (index as u64 / 5) * 20;
            }
        }
        assert_eq!(
            generate_cpu_preset(&request).unwrap().processes,
            uniform.processes
        );
    }
    let run = generate_cpu_preset(&config(CpuPreset::BurstyArrivals)).unwrap();
    assert!(
        run.processes
            .windows(2)
            .any(|pair| pair[0].arrival_time > pair[1].arrival_time)
    );
}

#[test]
fn invalid_seeds_and_counts_reuse_structured_field_errors_before_generation() {
    use CpuGenerationValidationCode as Code;
    for preset in PRESETS {
        for (seed, count, field, code) in [
            (
                MAX_SAFE_INTEGER + 1,
                0,
                "/seed",
                Code::ExceedsMaxSafeInteger,
            ),
            (u64::MAX, 1, "/seed", Code::ExceedsMaxSafeInteger),
            (0, 10_001, "/processCount", Code::ExceedsProcessLimit),
            (
                0,
                MAX_SAFE_INTEGER + 1,
                "/processCount",
                Code::ExceedsMaxSafeInteger,
            ),
            (0, u64::MAX, "/processCount", Code::ExceedsMaxSafeInteger),
        ] {
            let request = CpuPresetConfig {
                preset,
                seed,
                process_count: count,
            };
            let errors = vec![CpuGenerationValidationError {
                field: field.into(),
                code,
            }];
            assert_eq!(request.validate(), Err(errors.clone()));
            let expected = CpuGenerationError::InvalidConfiguration { errors };
            assert_eq!(generate_cpu_preset(&request), Err(expected.clone()));
            assert_eq!(
                serde_json::from_value::<CpuGenerationError>(
                    serde_json::to_value(&expected).unwrap()
                )
                .unwrap(),
                expected
            );
        }
    }
    let invalid = CpuPresetConfig {
        seed: MAX_SAFE_INTEGER + 1,
        process_count: 10_001,
        ..config(CpuPreset::BurstyArrivals)
    };
    assert_eq!(
        invalid
            .validate()
            .unwrap_err()
            .iter()
            .map(|error| error.field.as_str())
            .collect::<Vec<_>>(),
        vec!["/seed", "/processCount"]
    );
}

#[test]
fn preset_serialization_rejects_unknown_identifiers_fields_and_malformed_values() {
    for (preset, tag) in PRESETS.into_iter().zip([
        "cpuBoundBatch",
        "mixedBurstLengths",
        "shortJobHeavy",
        "longJobHeavy",
        "burstyArrivals",
    ]) {
        let request = config(preset);
        let encoded = json!({"preset":tag,"seed":42,"processCount":7});
        assert_eq!(serde_json::to_value(&request).unwrap(), encoded);
        assert_eq!(
            serde_json::from_value::<CpuPresetConfig>(encoded.clone()).unwrap(),
            request
        );
        for unknown in ["unknown", "ioBound", "CpuBoundBatch"] {
            let mut invalid = encoded.clone();
            invalid["preset"] = json!(unknown);
            assert!(serde_json::from_value::<CpuPresetConfig>(invalid).is_err());
        }
        for field in ["seed", "processCount"] {
            for value in [json!(-1), json!(1.5), json!("1"), json!(null)] {
                let mut invalid = encoded.clone();
                invalid[field] = value;
                assert!(serde_json::from_value::<CpuPresetConfig>(invalid).is_err());
            }
            let mut missing = encoded.clone();
            missing.as_object_mut().unwrap().remove(field);
            assert!(serde_json::from_value::<CpuPresetConfig>(missing).is_err());
        }
        let mut invalid = encoded.clone();
        invalid["algorithm"] = json!({"type":"fcfs"});
        assert!(serde_json::from_value::<CpuPresetConfig>(invalid).is_err());
        let run = generate_cpu_preset(&request).unwrap();
        let encoded_run = serde_json::to_value(&run).unwrap();
        assert_eq!(encoded_run["config"], encoded);
        assert_eq!(encoded_run["generatorVersion"], CPU_GENERATOR_VERSION);
        assert_eq!(encoded_run["presetVersion"], CPU_PRESET_VERSION);
        let mut invalid = encoded_run.clone();
        invalid["unknown"] = json!(true);
        assert!(serde_json::from_value::<GeneratedCpuPreset>(invalid).is_err());
        let mut invalid = encoded_run;
        invalid["config"]["unknown"] = json!(true);
        assert!(serde_json::from_value::<GeneratedCpuPreset>(invalid).is_err());
    }
}

#[test]
fn each_materialized_preset_runs_unchanged_through_all_five_policies() {
    for preset in PRESETS {
        let generated = generate_cpu_preset(&config(preset)).unwrap();
        let before = generated.clone();
        for algorithm in [
            Algorithm::Fcfs {},
            Algorithm::Sjf {},
            Algorithm::Srtf {},
            Algorithm::RoundRobin { time_quantum: 4 },
            Algorithm::Mlfq {
                time_quantums: vec![4, 8],
                priority_boost_interval: Some(20),
            },
        ] {
            let input = CpuWorkload {
                processes: generated.processes.clone(),
                algorithm,
                context_switch_overhead: 1,
            };
            assert_eq!(input.validate(), Ok(()));
            let original = input.clone();
            let trace = execute_cpu(
                &input,
                CpuExecutionOptions {
                    output_mode: CpuOutputMode::Trace,
                },
            )
            .unwrap();
            let summary = execute_cpu(
                &input,
                CpuExecutionOptions {
                    output_mode: CpuOutputMode::Summary,
                },
            )
            .unwrap();
            assert_eq!(trace.final_time, summary.final_time);
            assert_eq!(trace.metrics, summary.metrics);
            assert_eq!(trace.aggregates, summary.aggregates);
            assert_eq!(
                trace
                    .metrics
                    .iter()
                    .map(|metric| metric.process_id.as_str())
                    .collect::<Vec<_>>(),
                generated
                    .processes
                    .iter()
                    .map(|p| p.id.as_str())
                    .collect::<Vec<_>>()
            );
            assert_eq!(input, original);
        }
        assert_eq!(generated, before);
    }
}
