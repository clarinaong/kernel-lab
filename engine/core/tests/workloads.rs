use kernellab_core::scheduling::{
    Algorithm, CpuExecutionOptions, CpuOutputMode, CpuWorkload, MAX_SAFE_INTEGER, ProcessInput,
    ValidationCode, execute_cpu,
};
use kernellab_core::workloads::{
    CPU_GENERATOR_VERSION, CpuGenerationConfig, CpuGenerationError, CpuGenerationValidationCode,
    CpuGenerationValidationError, GeneratedCpuWorkload, MAX_GENERATED_PROCESSES, generate_cpu,
};
use serde_json::json;

fn config() -> CpuGenerationConfig {
    CpuGenerationConfig {
        seed: 42,
        process_count: 6,
        max_arrival_time: 20,
        min_cpu_burst: 1,
        max_cpu_burst: 9,
    }
}

#[test]
fn version_one_golden_output_fixes_seed_expansion_sampling_and_draw_order() {
    let input = config();
    let original = input.clone();
    let generated = generate_cpu(&input).unwrap();
    assert_eq!(generated.generator_version, "cpu-chacha8-v1");
    assert_eq!(generated.config, input);
    assert_eq!(generated, generate_cpu(&input).unwrap());
    assert_eq!(input, original);
    assert_eq!(
        generated.processes,
        vec![
            ProcessInput {
                id: "P1".into(),
                arrival_time: 11,
                cpu_burst: 7
            },
            ProcessInput {
                id: "P2".into(),
                arrival_time: 20,
                cpu_burst: 7
            },
            ProcessInput {
                id: "P3".into(),
                arrival_time: 0,
                cpu_burst: 1
            },
            ProcessInput {
                id: "P4".into(),
                arrival_time: 11,
                cpu_burst: 1
            },
            ProcessInput {
                id: "P5".into(),
                arrival_time: 10,
                cpu_burst: 4
            },
            ProcessInput {
                id: "P6".into(),
                arrival_time: 4,
                cpu_burst: 9
            },
        ]
    );
}

#[test]
fn zero_seed_count_and_fixed_ranges_are_valid() {
    let input = CpuGenerationConfig {
        seed: 0,
        process_count: 0,
        ..config()
    };
    let empty = generate_cpu(&input).unwrap();
    assert!(empty.processes.is_empty());
    assert_eq!(empty.config, input);
    assert_eq!(empty.generator_version, CPU_GENERATOR_VERSION);
    let input = CpuGenerationConfig {
        process_count: 3,
        max_arrival_time: 0,
        min_cpu_burst: 7,
        max_cpu_burst: 7,
        ..input
    };
    let generated = generate_cpu(&input).unwrap();
    assert_eq!(
        generated.processes,
        (1..=3)
            .map(|index| ProcessInput {
                id: format!("P{index}"),
                arrival_time: 0,
                cpu_burst: 7
            })
            .collect::<Vec<_>>()
    );
}

#[test]
fn inclusive_bounds_identifiers_and_generation_order_hold_for_many_seeds() {
    for seed in [0, 1, 42, MAX_SAFE_INTEGER] {
        let input = CpuGenerationConfig {
            seed,
            process_count: 1000,
            max_arrival_time: 2,
            min_cpu_burst: 3,
            max_cpu_burst: 5,
        };
        let generated = generate_cpu(&input).unwrap();
        assert_eq!(generated.processes.len(), 1000);
        for (index, process) in generated.processes.iter().enumerate() {
            assert_eq!(process.id, format!("P{}", index + 1));
            assert!(process.arrival_time <= 2);
            assert!((3..=5).contains(&process.cpu_burst));
        }
        for arrival in 0..=2 {
            assert!(
                generated
                    .processes
                    .iter()
                    .any(|p| p.arrival_time == arrival)
            );
        }
        for burst in 3..=5 {
            assert!(generated.processes.iter().any(|p| p.cpu_burst == burst));
        }
        assert!(
            generated
                .processes
                .windows(2)
                .any(|pair| pair[0].arrival_time > pair[1].arrival_time)
        );
        let workload = CpuWorkload {
            processes: generated.processes,
            algorithm: Algorithm::Fcfs {},
            context_switch_overhead: 0,
        };
        assert_eq!(workload.validate(), Ok(()));
    }
}

#[test]
fn generation_limit_is_inclusive_and_invalid_counts_are_rejected() {
    let input = CpuGenerationConfig {
        process_count: MAX_GENERATED_PROCESSES,
        min_cpu_burst: 1,
        max_cpu_burst: 1,
        ..config()
    };
    assert_eq!(generate_cpu(&input).unwrap().processes.len(), 10_000);
    for (count, code) in [
        (10_001, CpuGenerationValidationCode::ExceedsProcessLimit),
        (
            MAX_SAFE_INTEGER + 1,
            CpuGenerationValidationCode::ExceedsMaxSafeInteger,
        ),
        (u64::MAX, CpuGenerationValidationCode::ExceedsMaxSafeInteger),
    ] {
        let invalid = CpuGenerationConfig {
            process_count: count,
            ..input.clone()
        };
        assert_eq!(
            generate_cpu(&invalid),
            Err(CpuGenerationError::InvalidConfiguration {
                errors: vec![CpuGenerationValidationError {
                    field: "/processCount".into(),
                    code
                }]
            })
        );
    }
}

#[test]
fn configuration_errors_are_field_addressable_and_in_stable_order() {
    use CpuGenerationValidationCode as Code;
    let invalid = CpuGenerationConfig {
        seed: MAX_SAFE_INTEGER + 1,
        process_count: 10_001,
        max_arrival_time: MAX_SAFE_INTEGER + 1,
        min_cpu_burst: MAX_SAFE_INTEGER + 1,
        max_cpu_burst: 0,
    };
    let expected = vec![
        ("/seed", Code::ExceedsMaxSafeInteger),
        ("/processCount", Code::ExceedsProcessLimit),
        ("/maxArrivalTime", Code::ExceedsMaxSafeInteger),
        ("/minCpuBurst", Code::ExceedsMaxSafeInteger),
        ("/maxCpuBurst", Code::MustBePositive),
        ("/maxCpuBurst", Code::InvalidBurstRange),
    ]
    .into_iter()
    .map(|(field, code)| CpuGenerationValidationError {
        field: field.into(),
        code,
    })
    .collect::<Vec<_>>();
    assert_eq!(invalid.validate(), Err(expected.clone()));
    assert_eq!(
        generate_cpu(&invalid),
        Err(CpuGenerationError::InvalidConfiguration { errors: expected })
    );
    for (input, field, code) in [
        (
            CpuGenerationConfig {
                min_cpu_burst: 0,
                ..config()
            },
            "/minCpuBurst",
            Code::MustBePositive,
        ),
        (
            CpuGenerationConfig {
                max_cpu_burst: MAX_SAFE_INTEGER + 1,
                ..config()
            },
            "/maxCpuBurst",
            Code::ExceedsMaxSafeInteger,
        ),
        (
            CpuGenerationConfig {
                min_cpu_burst: 10,
                max_cpu_burst: 9,
                ..config()
            },
            "/maxCpuBurst",
            Code::InvalidBurstRange,
        ),
    ] {
        assert_eq!(
            input.validate(),
            Err(vec![CpuGenerationValidationError {
                field: field.into(),
                code
            }])
        );
    }
    // Empty generation still validates every configured range.
    assert!(
        generate_cpu(&CpuGenerationConfig {
            process_count: 0,
            min_cpu_burst: 0,
            ..config()
        })
        .is_err()
    );
}

#[test]
fn safe_tick_boundaries_and_generated_total_burst_limits_use_existing_validation() {
    let input = CpuGenerationConfig {
        seed: MAX_SAFE_INTEGER,
        process_count: 1,
        max_arrival_time: MAX_SAFE_INTEGER,
        min_cpu_burst: MAX_SAFE_INTEGER,
        max_cpu_burst: MAX_SAFE_INTEGER,
    };
    let generated = generate_cpu(&input).unwrap();
    assert_eq!(generated.processes[0].cpu_burst, MAX_SAFE_INTEGER);
    assert!(generated.processes[0].arrival_time <= MAX_SAFE_INTEGER);
    let workload = CpuWorkload {
        processes: generated.processes,
        algorithm: Algorithm::Fcfs {},
        context_switch_overhead: 0,
    };
    assert_eq!(workload.validate(), Ok(()));
    for count in [2, 10_000] {
        let error = generate_cpu(&CpuGenerationConfig {
            process_count: count,
            ..input.clone()
        })
        .unwrap_err();
        let CpuGenerationError::InvalidProcesses { errors } = &error else {
            panic!("Expected generated process validation")
        };
        assert_eq!(errors.len(), 1);
        assert_eq!(errors[0].field, "/processes");
        assert_eq!(
            errors[0].code,
            ValidationCode::TotalBurstExceedsMaxSafeInteger
        );
        assert_eq!(
            serde_json::from_value::<CpuGenerationError>(serde_json::to_value(&error).unwrap())
                .unwrap(),
            error
        );
    }
}

#[test]
fn serialization_round_trips_and_unknown_fields_are_rejected() {
    let input = config();
    let encoded =
        json!({"seed":42,"processCount":6,"maxArrivalTime":20,"minCpuBurst":1,"maxCpuBurst":9});
    assert_eq!(serde_json::to_value(&input).unwrap(), encoded);
    assert_eq!(
        serde_json::from_value::<CpuGenerationConfig>(encoded.clone()).unwrap(),
        input
    );
    let generated = generate_cpu(&input).unwrap();
    let result = serde_json::to_value(&generated).unwrap();
    assert_eq!(result["generatorVersion"], CPU_GENERATOR_VERSION);
    assert_eq!(
        serde_json::from_value::<GeneratedCpuWorkload>(result.clone()).unwrap(),
        generated
    );
    let error = generate_cpu(&CpuGenerationConfig {
        seed: MAX_SAFE_INTEGER + 1,
        ..input
    })
    .unwrap_err();
    let encoded_error = serde_json::to_value(&error).unwrap();
    assert_eq!(encoded_error["type"], "invalidConfiguration");
    assert_eq!(
        encoded_error["errors"][0],
        json!({"field":"/seed","code":"ExceedsMaxSafeInteger"})
    );
    assert_eq!(
        serde_json::from_value::<CpuGenerationError>(encoded_error.clone()).unwrap(),
        error
    );
    let mut extra = encoded.clone();
    extra["algorithm"] = json!({"type":"fcfs"});
    assert!(serde_json::from_value::<CpuGenerationConfig>(extra).is_err());
    let mut extra = result;
    extra["unknown"] = json!(true);
    assert!(serde_json::from_value::<GeneratedCpuWorkload>(extra).is_err());
    let mut extra = encoded_error;
    extra["unknown"] = json!(true);
    assert!(serde_json::from_value::<CpuGenerationError>(extra).is_err());
    for invalid in [json!(-1), json!(1.5), json!("42")] {
        let mut extra = encoded.clone();
        extra["seed"] = invalid;
        assert!(serde_json::from_value::<CpuGenerationConfig>(extra).is_err());
    }
}

#[test]
fn generated_processes_are_reusable_unchanged_across_all_five_policies() {
    let generated = generate_cpu(&config()).unwrap();
    let original = generated.clone();
    for algorithm in [
        Algorithm::Fcfs {},
        Algorithm::Sjf {},
        Algorithm::Srtf {},
        Algorithm::RoundRobin { time_quantum: 2 },
        Algorithm::Mlfq {
            time_quantums: vec![2, 4],
            priority_boost_interval: Some(7),
        },
    ] {
        let input = CpuWorkload {
            processes: generated.processes.clone(),
            algorithm,
            context_switch_overhead: 1,
        };
        assert_eq!(input.validate(), Ok(()));
        let before = input.clone();
        for output_mode in [CpuOutputMode::Trace, CpuOutputMode::Summary] {
            let run = execute_cpu(&input, CpuExecutionOptions { output_mode }).unwrap();
            assert_eq!(run.metrics.len(), generated.processes.len());
            for (metric, process) in run.metrics.iter().zip(&generated.processes) {
                assert_eq!(metric.process_id, process.id);
            }
        }
        assert_eq!(input, before);
    }
    assert_eq!(generated, original);
}
