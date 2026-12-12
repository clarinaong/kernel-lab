use kernellab_core::scheduling::{
    Algorithm, CpuExecutionOptions, CpuExecutionResult, CpuOutputMode, CpuTrace, CpuWorkload,
    ExecutionError, MAX_SAFE_INTEGER, ProcessInput, execute_fcfs, execute_fcfs_with_options,
};
use serde_json::json;

fn workload(processes: &[(&str, u64, u64)]) -> CpuWorkload {
    CpuWorkload {
        processes: processes
            .iter()
            .map(|&(id, arrival_time, cpu_burst)| ProcessInput {
                id: id.into(),
                arrival_time,
                cpu_burst,
            })
            .collect(),
        algorithm: Algorithm::Fcfs {},
        context_switch_overhead: 0,
    }
}

fn options(output_mode: CpuOutputMode) -> CpuExecutionOptions {
    CpuExecutionOptions { output_mode }
}

#[test]
fn modes_have_identical_metrics_and_trace_matches_the_existing_wrapper() {
    for processes in [
        vec![],
        vec![(" P α ", 0, 3)],
        vec![("late", 10, 3)],
        vec![("A", 2, 1), ("B", 10, 2)],
        vec![("Z", 0, 2), ("A", 0, 1)],
        vec![
            ("B", 3, 2),
            ("D", 7, 1),
            ("A", 2, 5),
            ("C", 3, 1),
            ("E", 7, 1),
        ],
        vec![("P1", 0, 5), ("P2", 1, 2), ("P3", 2, 1)],
        vec![("A", 1, 1), ("B", MAX_SAFE_INTEGER - 1, 1)],
        vec![("A", 0, MAX_SAFE_INTEGER - 1), ("B", 0, 1)],
    ] {
        let input = workload(&processes);
        let original = input.clone();
        let trace = execute_fcfs_with_options(&input, options(CpuOutputMode::Trace)).unwrap();
        let summary = execute_fcfs_with_options(&input, options(CpuOutputMode::Summary)).unwrap();
        let existing = execute_fcfs(&input).unwrap();
        assert_eq!(summary.final_time, trace.final_time);
        assert_eq!(summary.metrics, trace.metrics);
        assert_eq!(summary.aggregates, trace.aggregates);
        assert!(summary.trace.is_none());
        let history = trace.trace.as_ref().unwrap();
        assert_eq!(history.events, existing.events);
        assert_eq!(history.intervals, existing.intervals);
        assert_eq!(trace.final_time, existing.final_time);
        assert_eq!(trace.metrics, existing.metrics);
        assert_eq!(trace.aggregates, existing.aggregates);
        assert_eq!(
            execute_fcfs_with_options(&input, options(CpuOutputMode::Summary)).unwrap(),
            summary
        );
        assert_eq!(input, original);
        for result in [&trace, &summary] {
            let encoded = serde_json::to_string(result).unwrap();
            assert_eq!(
                serde_json::from_str::<CpuExecutionResult>(&encoded).unwrap(),
                *result
            );
        }
    }
}

#[test]
fn summary_omission_is_distinct_from_a_collected_empty_trace() {
    let input = workload(&[]);
    let trace = execute_fcfs_with_options(&input, options(CpuOutputMode::Trace)).unwrap();
    let summary = execute_fcfs_with_options(&input, options(CpuOutputMode::Summary)).unwrap();
    assert_eq!(trace.trace, Some(CpuTrace::default()));
    assert_eq!(
        serde_json::to_value(trace).unwrap()["trace"],
        json!({"events":[], "intervals":[]})
    );
    let encoded = serde_json::to_value(summary).unwrap();
    assert!(encoded.as_object().unwrap().contains_key("trace"));
    assert!(encoded["trace"].is_null());
    assert!(encoded.get("events").is_none());
    assert!(encoded.get("intervals").is_none());
}

fn assert_equivalent_error(input: &CpuWorkload) -> ExecutionError {
    let expected = execute_fcfs(input).unwrap_err();
    for mode in [CpuOutputMode::Trace, CpuOutputMode::Summary] {
        assert_eq!(
            execute_fcfs_with_options(input, options(mode)),
            Err(expected.clone())
        );
    }
    expected
}

#[test]
fn validation_and_support_errors_are_identical_in_both_modes() {
    let mut invalid = workload(&[("", MAX_SAFE_INTEGER + 1, 0), ("", 0, 1)]);
    invalid.algorithm = Algorithm::RoundRobin { time_quantum: 0 };
    invalid.context_switch_overhead = MAX_SAFE_INTEGER + 1;
    assert_eq!(
        assert_equivalent_error(&invalid),
        ExecutionError::InvalidInput {
            errors: invalid.validate().unwrap_err(),
        }
    );
    for algorithm in [
        Algorithm::Sjf {},
        Algorithm::Srtf {},
        Algorithm::RoundRobin { time_quantum: 1 },
        Algorithm::Mlfq {
            time_quantums: vec![1, 2],
            priority_boost_interval: Some(4),
        },
    ] {
        for processes in [vec![], vec![("P", 0, 1)]] {
            let mut input = workload(&processes);
            input.algorithm = algorithm.clone();
            assert_eq!(input.validate(), Ok(()));
            assert_eq!(
                assert_equivalent_error(&input),
                ExecutionError::UnsupportedAlgorithm {
                    algorithm: algorithm.clone(),
                }
            );
        }
    }
    for processes in [vec![], vec![("P", 0, 1)]] {
        let mut input = workload(&processes);
        input.context_switch_overhead = 1;
        assert_eq!(
            assert_equivalent_error(&input),
            ExecutionError::UnsupportedContextSwitchOverhead {
                context_switch_overhead: 1,
            }
        );
    }
}

#[test]
fn timestamp_overflow_is_identical_in_both_modes() {
    for processes in [
        vec![("P", MAX_SAFE_INTEGER, 1)],
        vec![("P", MAX_SAFE_INTEGER - 1, 2)],
        vec![("A", 1, MAX_SAFE_INTEGER - 1), ("B", 2, 1)],
    ] {
        let input = workload(&processes);
        assert_eq!(input.validate(), Ok(()));
        assert!(matches!(
            assert_equivalent_error(&input),
            ExecutionError::TimestampOverflow { .. }
        ));
    }
}

#[test]
fn options_serialize_separately_from_workload_configuration() {
    for (mode, tag) in [
        (CpuOutputMode::Trace, "trace"),
        (CpuOutputMode::Summary, "summary"),
    ] {
        let encoded = serde_json::to_value(options(mode)).unwrap();
        assert_eq!(encoded, json!({"outputMode":tag}));
        assert_eq!(
            serde_json::from_value::<CpuExecutionOptions>(encoded).unwrap(),
            options(mode)
        );
        assert_eq!(serde_json::to_value(mode).unwrap(), tag);
        assert_eq!(
            serde_json::from_value::<CpuOutputMode>(json!(tag)).unwrap(),
            mode
        );
    }
    assert!(
        serde_json::from_value::<CpuExecutionOptions>(json!({"outputMode":"unknown"})).is_err()
    );
    assert!(
        serde_json::from_value::<CpuExecutionOptions>(json!({"outputMode":"trace", "extra":true}))
            .is_err()
    );
    let mut input = serde_json::to_value(workload(&[])).unwrap();
    assert!(input.get("outputMode").is_none());
    input["outputMode"] = json!("summary");
    assert!(serde_json::from_value::<CpuWorkload>(input).is_err());
}
