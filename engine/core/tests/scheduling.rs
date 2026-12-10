use kernellab_core::scheduling::{
    Algorithm, CpuWorkload, MAX_SAFE_INTEGER, ProcessInput, ValidationCode, ValidationError,
};
use serde_json::{Value, json};

fn process(id: &str, arrival_time: u64, cpu_burst: u64) -> ProcessInput {
    ProcessInput {
        id: id.into(),
        arrival_time,
        cpu_burst,
    }
}

fn workload(processes: Vec<ProcessInput>, algorithm: Algorithm) -> CpuWorkload {
    CpuWorkload {
        processes,
        algorithm,
        context_switch_overhead: 0,
    }
}

fn error(field: &str, code: ValidationCode) -> ValidationError {
    ValidationError {
        field: field.into(),
        code,
    }
}

#[test]
fn empty_and_valid_workloads_accept_zero_arrival_and_overhead() {
    assert_eq!(workload(vec![], Algorithm::Fcfs {}).validate(), Ok(()));
    let input = workload(
        vec![process("first", 0, 3), process("second", 2, 4)],
        Algorithm::Sjf {},
    );
    assert_eq!(input.validate(), Ok(()));
}

#[test]
fn identifiers_are_checked_exactly_without_normalization() {
    let input = workload(
        vec![
            process("P", 0, 1),
            process(" P ", 0, 1),
            process("p", 0, 1),
            process("P", 0, 1),
            process("", 0, 1),
            process(" \t\n\u{2003}", 0, 1),
        ],
        Algorithm::Fcfs {},
    );
    let before = input.clone();
    assert_eq!(
        input.validate(),
        Err(vec![
            error("/processes/3/id", ValidationCode::DuplicateIdentifier),
            error("/processes/4/id", ValidationCode::BlankIdentifier),
            error("/processes/5/id", ValidationCode::BlankIdentifier),
        ])
    );
    assert_eq!(input, before);
}

#[test]
fn zero_bursts_are_rejected() {
    assert_eq!(
        workload(vec![process("P", 0, 0)], Algorithm::Srtf {}).validate(),
        Err(vec![error(
            "/processes/0/cpuBurst",
            ValidationCode::MustBePositive
        )])
    );
}

#[test]
fn round_robin_quantum_must_be_positive_and_safe() {
    for (quantum, code) in [
        (0, ValidationCode::MustBePositive),
        (MAX_SAFE_INTEGER + 1, ValidationCode::ExceedsMaxSafeInteger),
    ] {
        assert_eq!(
            workload(
                vec![],
                Algorithm::RoundRobin {
                    time_quantum: quantum
                }
            )
            .validate(),
            Err(vec![error("/algorithm/timeQuantum", code)])
        );
    }
    for time_quantum in [1, MAX_SAFE_INTEGER] {
        assert_eq!(
            workload(vec![], Algorithm::RoundRobin { time_quantum }).validate(),
            Ok(())
        );
    }
}

#[test]
fn mlfq_requires_levels_and_valid_quantums_and_boosts() {
    assert_eq!(
        workload(
            vec![],
            Algorithm::Mlfq {
                time_quantums: vec![],
                priority_boost_interval: Some(0),
            }
        )
        .validate(),
        Err(vec![
            error("/algorithm/timeQuantums", ValidationCode::EmptyTimeQuantums),
            error(
                "/algorithm/priorityBoostInterval",
                ValidationCode::MustBePositive
            ),
        ])
    );
    assert_eq!(
        workload(
            vec![],
            Algorithm::Mlfq {
                time_quantums: vec![0, MAX_SAFE_INTEGER + 1],
                priority_boost_interval: Some(MAX_SAFE_INTEGER + 1),
            }
        )
        .validate(),
        Err(vec![
            error("/algorithm/timeQuantums/0", ValidationCode::MustBePositive),
            error(
                "/algorithm/timeQuantums/1",
                ValidationCode::ExceedsMaxSafeInteger
            ),
            error(
                "/algorithm/priorityBoostInterval",
                ValidationCode::ExceedsMaxSafeInteger
            ),
        ])
    );
    for priority_boost_interval in [None, Some(1), Some(MAX_SAFE_INTEGER)] {
        assert_eq!(
            workload(
                vec![],
                Algorithm::Mlfq {
                    time_quantums: vec![1, MAX_SAFE_INTEGER, 2],
                    priority_boost_interval,
                }
            )
            .validate(),
            Ok(())
        );
    }
}

#[test]
fn safe_integer_boundary_is_inclusive_for_all_time_inputs() {
    let mut input = workload(
        vec![process("P", MAX_SAFE_INTEGER, MAX_SAFE_INTEGER)],
        Algorithm::Fcfs {},
    );
    input.context_switch_overhead = MAX_SAFE_INTEGER;
    assert_eq!(input.validate(), Ok(()));
    input.processes[0].arrival_time += 1;
    input.processes[0].cpu_burst += 1;
    input.context_switch_overhead += 1;
    assert_eq!(
        input.validate(),
        Err(vec![
            error(
                "/processes/0/arrivalTime",
                ValidationCode::ExceedsMaxSafeInteger
            ),
            error(
                "/processes/0/cpuBurst",
                ValidationCode::ExceedsMaxSafeInteger
            ),
            error(
                "/processes",
                ValidationCode::TotalBurstExceedsMaxSafeInteger
            ),
            error(
                "/contextSwitchOverhead",
                ValidationCode::ExceedsMaxSafeInteger
            ),
        ])
    );
}

#[test]
fn burst_totals_use_checked_addition_and_the_safe_integer_limit() {
    let mut input = workload(
        vec![process("A", 0, MAX_SAFE_INTEGER - 1), process("B", 0, 1)],
        Algorithm::Fcfs {},
    );
    assert_eq!(input.validate(), Ok(()));
    input.processes[1].cpu_burst = 2;
    assert_eq!(
        input.validate(),
        Err(vec![error(
            "/processes",
            ValidationCode::TotalBurstExceedsMaxSafeInteger
        )])
    );
    input.processes = vec![
        process("A", 0, u64::MAX),
        process("B", 0, 1),
        process("C", 0, 0),
    ];
    assert_eq!(
        input.validate(),
        Err(vec![
            error(
                "/processes/0/cpuBurst",
                ValidationCode::ExceedsMaxSafeInteger
            ),
            error("/processes/2/cpuBurst", ValidationCode::MustBePositive),
            error(
                "/processes",
                ValidationCode::TotalBurstExceedsMaxSafeInteger
            ),
        ])
    );
}

#[test]
fn all_errors_have_stable_documented_order() {
    let mut input = workload(
        vec![process("", MAX_SAFE_INTEGER + 1, 0), process("", 0, 0)],
        Algorithm::Mlfq {
            time_quantums: vec![0, 0],
            priority_boost_interval: Some(0),
        },
    );
    input.context_switch_overhead = MAX_SAFE_INTEGER + 1;
    let expected = vec![
        error("/processes/0/id", ValidationCode::BlankIdentifier),
        error(
            "/processes/0/arrivalTime",
            ValidationCode::ExceedsMaxSafeInteger,
        ),
        error("/processes/0/cpuBurst", ValidationCode::MustBePositive),
        error("/processes/1/id", ValidationCode::BlankIdentifier),
        error("/processes/1/id", ValidationCode::DuplicateIdentifier),
        error("/processes/1/cpuBurst", ValidationCode::MustBePositive),
        error(
            "/contextSwitchOverhead",
            ValidationCode::ExceedsMaxSafeInteger,
        ),
        error("/algorithm/timeQuantums/0", ValidationCode::MustBePositive),
        error("/algorithm/timeQuantums/1", ValidationCode::MustBePositive),
        error(
            "/algorithm/priorityBoostInterval",
            ValidationCode::MustBePositive,
        ),
    ];
    for _ in 0..10 {
        assert_eq!(input.validate(), Err(expected.clone()));
    }
}

#[test]
fn serialized_shape_and_round_trips_preserve_process_order_and_ids() {
    let policies = [
        (Algorithm::Fcfs {}, json!({"type":"fcfs"})),
        (Algorithm::Sjf {}, json!({"type":"sjf"})),
        (Algorithm::Srtf {}, json!({"type":"srtf"})),
        (
            Algorithm::RoundRobin { time_quantum: 3 },
            json!({"type":"roundRobin","timeQuantum":3}),
        ),
        (
            Algorithm::Mlfq {
                time_quantums: vec![2, 4],
                priority_boost_interval: None,
            },
            json!({"type":"mlfq","timeQuantums":[2,4],"priorityBoostInterval":null}),
        ),
        (
            Algorithm::Mlfq {
                time_quantums: vec![2, 4],
                priority_boost_interval: Some(10),
            },
            json!({"type":"mlfq","timeQuantums":[2,4],"priorityBoostInterval":10}),
        ),
    ];
    for (algorithm, shape) in policies {
        let input = workload(vec![process(" Z ", 8, 2), process("A", 0, 1)], algorithm);
        let expected = json!({
            "processes":[{"id":" Z ","arrivalTime":8,"cpuBurst":2},{"id":"A","arrivalTime":0,"cpuBurst":1}],
            "algorithm":shape,"contextSwitchOverhead":0,
        });
        assert_eq!(serde_json::to_value(&input).unwrap(), expected);
        let decoded: CpuWorkload =
            serde_json::from_str(&serde_json::to_string(&input).unwrap()).unwrap();
        assert_eq!(decoded, input);
        assert_eq!(decoded.validate(), Ok(()));
    }
    let policy: Algorithm =
        serde_json::from_value(json!({"type":"mlfq","timeQuantums":[1]})).unwrap();
    assert_eq!(
        policy,
        Algorithm::Mlfq {
            time_quantums: vec![1],
            priority_boost_interval: None
        }
    );
}

#[test]
fn unknown_configuration_fields_and_policies_are_rejected() {
    let base = json!({"processes":[{"id":"P","arrivalTime":0,"cpuBurst":1}],"algorithm":{"type":"fcfs"},"contextSwitchOverhead":0});
    for (pointer, value) in [
        ("", json!({"cores":2})),
        ("/processes/0", json!({"ioBurst":1})),
        ("/algorithm", json!({"type":"unknown"})),
        ("/algorithm", json!({"type":"fcfs","timeQuantum":2})),
        ("/algorithm", json!({"type":"sjf","extra":true})),
        ("/algorithm", json!({"type":"srtf","extra":true})),
        (
            "/algorithm",
            json!({"type":"roundRobin","timeQuantum":2,"timeQuantums":[2]}),
        ),
        (
            "/algorithm",
            json!({"type":"mlfq","timeQuantums":[2],"timeQuantum":2}),
        ),
    ] {
        let mut invalid = base.clone();
        let target = invalid
            .pointer_mut(pointer)
            .unwrap()
            .as_object_mut()
            .unwrap();
        target.extend(value.as_object().unwrap().clone());
        assert!(
            serde_json::from_value::<CpuWorkload>(invalid).is_err(),
            "{pointer}: {value}"
        );
    }
}

#[test]
fn negative_fractional_and_out_of_range_integer_fields_are_rejected() {
    for value in [
        json!(-1),
        json!(0.5),
        Value::String("18446744073709551616".into()),
    ] {
        let input = json!({"id":"P","arrivalTime":value,"cpuBurst":1});
        assert!(serde_json::from_value::<ProcessInput>(input).is_err());
    }
    assert!(
        serde_json::from_str::<ProcessInput>(
            r#"{"id":"P","arrivalTime":18446744073709551616,"cpuBurst":1}"#
        )
        .is_err()
    );
}

#[test]
fn semantic_validation_is_explicit_after_deserialization() {
    let input: CpuWorkload = serde_json::from_value(json!({"processes":[{"id":"","arrivalTime":0,"cpuBurst":0}],"algorithm":{"type":"fcfs"},"contextSwitchOverhead":0})).unwrap();
    assert_eq!(
        input.validate(),
        Err(vec![
            error("/processes/0/id", ValidationCode::BlankIdentifier),
            error("/processes/0/cpuBurst", ValidationCode::MustBePositive),
        ])
    );
}
