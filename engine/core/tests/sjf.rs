use kernellab_core::scheduling::{
    AggregateMetrics, Algorithm, CpuEvent, CpuExecutionOptions, CpuExecutionResult, CpuInterval,
    CpuOutputMode, CpuWorkload, ExecutionError, LatencyMetrics, MAX_SAFE_INTEGER, ProcessInput,
    ProcessMetrics, execute_cpu, execute_fcfs, execute_fcfs_with_options,
};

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
        algorithm: Algorithm::Sjf {},
        context_switch_overhead: 0,
    }
}

fn options(output_mode: CpuOutputMode) -> CpuExecutionOptions {
    CpuExecutionOptions { output_mode }
}

fn execute(input: &CpuWorkload) -> CpuExecutionResult {
    let original = input.clone();
    let trace = execute_cpu(input, options(CpuOutputMode::Trace)).unwrap();
    let summary = execute_cpu(input, options(CpuOutputMode::Summary)).unwrap();
    assert!(summary.trace.is_none());
    assert_eq!(trace.final_time, summary.final_time);
    assert_eq!(trace.metrics, summary.metrics);
    assert_eq!(trace.aggregates, summary.aggregates);
    assert_eq!(trace.metrics.len(), input.processes.len());
    for (process, metrics) in input.processes.iter().zip(&trace.metrics) {
        assert_eq!(metrics.process_id, process.id);
        assert_eq!(metrics.waiting_time, metrics.response_time);
        assert_eq!(
            metrics.turnaround_time,
            metrics.waiting_time + process.cpu_burst
        );
        assert_eq!(
            metrics.completion_time,
            process.arrival_time + metrics.turnaround_time
        );
    }
    for _ in 0..3 {
        assert_eq!(
            execute_cpu(input, options(CpuOutputMode::Trace)).unwrap(),
            trace
        );
        assert_eq!(
            execute_cpu(input, options(CpuOutputMode::Summary)).unwrap(),
            summary
        );
    }
    for result in [&trace, &summary] {
        assert_eq!(
            serde_json::from_str::<CpuExecutionResult>(&serde_json::to_string(result).unwrap())
                .unwrap(),
            *result
        );
    }
    assert_eq!(*input, original);
    trace
}

fn intervals(run: &CpuExecutionResult) -> Vec<(&str, u64, u64)> {
    run.trace
        .as_ref()
        .unwrap()
        .intervals
        .iter()
        .map(|interval| match interval {
            CpuInterval::Execution {
                process_id,
                start,
                end,
            } => (process_id.as_str(), *start, *end),
            CpuInterval::Idle { start, end } => ("idle", *start, *end),
            CpuInterval::ContextSwitch { .. } => {
                panic!("Zero-overhead runs must not collect switching intervals.")
            }
        })
        .collect()
}

fn latency(mean: f64, p50: u64, p95: u64) -> LatencyMetrics {
    LatencyMetrics {
        mean: Some(mean),
        p50: Some(p50),
        p95: Some(p95),
    }
}

#[test]
fn empty_and_single_process_workloads() {
    let empty = execute(&workload(&[]));
    assert_eq!(empty.final_time, 0);
    assert!(empty.metrics.is_empty());
    assert_eq!(empty.aggregates, AggregateMetrics::default());
    assert!(empty.trace.as_ref().unwrap().events.is_empty());
    assert!(intervals(&empty).is_empty());
    let single = execute(&workload(&[(" P α ", 0, 3)]));
    assert_eq!(intervals(&single), vec![(" P α ", 0, 3)]);
    assert_eq!(
        single.metrics,
        vec![ProcessMetrics {
            process_id: " P α ".into(),
            completion_time: 3,
            turnaround_time: 3,
            waiting_time: 0,
            response_time: 0,
        }]
    );
}

#[test]
fn known_sjf_case_is_nonpreemptive_with_chronological_arrivals() {
    let run = execute(&workload(&[
        ("P1", 0, 6),
        ("P2", 1, 4),
        ("P3", 2, 1),
        ("P4", 2, 1),
    ]));
    assert_eq!(
        intervals(&run),
        vec![("P1", 0, 6), ("P3", 6, 7), ("P4", 7, 8), ("P2", 8, 12)]
    );
    assert_eq!(
        run.trace.as_ref().unwrap().events,
        vec![
            CpuEvent::Arrival {
                process_id: "P1".into(),
                time: 0
            },
            CpuEvent::Dispatch {
                process_id: "P1".into(),
                time: 0
            },
            CpuEvent::Arrival {
                process_id: "P2".into(),
                time: 1
            },
            CpuEvent::Arrival {
                process_id: "P3".into(),
                time: 2
            },
            CpuEvent::Arrival {
                process_id: "P4".into(),
                time: 2
            },
            CpuEvent::Completion {
                process_id: "P1".into(),
                time: 6
            },
            CpuEvent::Dispatch {
                process_id: "P3".into(),
                time: 6
            },
            CpuEvent::Completion {
                process_id: "P3".into(),
                time: 7
            },
            CpuEvent::Dispatch {
                process_id: "P4".into(),
                time: 7
            },
            CpuEvent::Completion {
                process_id: "P4".into(),
                time: 8
            },
            CpuEvent::Dispatch {
                process_id: "P2".into(),
                time: 8
            },
            CpuEvent::Completion {
                process_id: "P2".into(),
                time: 12
            },
        ]
    );
    let expected = [
        ("P1", 6, 6, 0),
        ("P2", 12, 11, 7),
        ("P3", 7, 5, 4),
        ("P4", 8, 6, 5),
    ];
    for (metrics, (id, completion_time, turnaround_time, waiting_time)) in
        run.metrics.iter().zip(expected)
    {
        assert_eq!(
            *metrics,
            ProcessMetrics {
                process_id: id.into(),
                completion_time,
                turnaround_time,
                waiting_time,
                response_time: waiting_time,
            }
        );
    }
    assert_eq!(
        run.aggregates,
        AggregateMetrics {
            completed_processes: 4,
            total_duration: 12,
            busy_time: 12,
            idle_time: 0,
            context_switch_time: 0,
            context_switch_count: 3,
            cpu_utilization: 1.0,
            throughput: 4.0 / 12.0,
            waiting: latency(4.0, 4, 7),
            turnaround: latency(7.0, 6, 11),
            response: latency(4.0, 4, 7),
        }
    );
}

#[test]
fn simultaneous_arrivals_select_shortest_burst_then_input_order() {
    let run = execute(&workload(&[
        ("long", 0, 5),
        ("first", 0, 1),
        ("medium", 0, 3),
        ("second", 0, 1),
    ]));
    assert_eq!(
        intervals(&run),
        vec![
            ("first", 0, 1),
            ("second", 1, 2),
            ("medium", 2, 5),
            ("long", 5, 10)
        ]
    );
    assert_eq!(
        &run.trace.as_ref().unwrap().events[..4],
        &[
            CpuEvent::Arrival {
                process_id: "long".into(),
                time: 0
            },
            CpuEvent::Arrival {
                process_id: "first".into(),
                time: 0
            },
            CpuEvent::Arrival {
                process_id: "medium".into(),
                time: 0
            },
            CpuEvent::Arrival {
                process_id: "second".into(),
                time: 0
            },
        ]
    );
}

#[test]
fn equal_bursts_use_arrival_before_input_order() {
    let run = execute(&workload(&[
        ("later", 2, 2),
        ("first-tie", 1, 2),
        ("runner", 0, 5),
        ("second-tie", 1, 2),
    ]));
    assert_eq!(
        intervals(&run),
        vec![
            ("runner", 0, 5),
            ("first-tie", 5, 7),
            ("second-tie", 7, 9),
            ("later", 9, 11)
        ]
    );
}

#[test]
fn arrivals_at_completion_are_emitted_before_selecting_the_next_job() {
    let run = execute(&workload(&[
        ("queued", 1, 4),
        ("runner", 0, 6),
        ("first", 6, 1),
        ("second", 6, 1),
    ]));
    assert_eq!(
        intervals(&run),
        vec![
            ("runner", 0, 6),
            ("first", 6, 7),
            ("second", 7, 8),
            ("queued", 8, 12)
        ]
    );
    let boundary: Vec<_> = run
        .trace
        .as_ref()
        .unwrap()
        .events
        .iter()
        .filter(|event| match event {
            CpuEvent::Arrival { time, .. }
            | CpuEvent::Dispatch { time, .. }
            | CpuEvent::Completion { time, .. }
            | CpuEvent::Preemption { time, .. }
            | CpuEvent::QuantumExpiration { time, .. }
            | CpuEvent::ContextSwitchStart { time, .. }
            | CpuEvent::ContextSwitchEnd { time }
            | CpuEvent::QueueDispatch { time, .. }
            | CpuEvent::QueueLevelChange { time, .. }
            | CpuEvent::PriorityPreemption { time, .. } => *time == 6,
        })
        .cloned()
        .collect();
    assert_eq!(
        boundary,
        vec![
            CpuEvent::Completion {
                process_id: "runner".into(),
                time: 6
            },
            CpuEvent::Arrival {
                process_id: "first".into(),
                time: 6
            },
            CpuEvent::Arrival {
                process_id: "second".into(),
                time: 6
            },
            CpuEvent::Dispatch {
                process_id: "first".into(),
                time: 6
            },
        ]
    );
}

#[test]
fn unsorted_idle_gaps_and_safe_integer_boundaries() {
    let run = execute(&workload(&[("C", 20, 1), ("A", 2, 3), ("B", 10, 2)]));
    assert_eq!(
        intervals(&run),
        vec![
            ("idle", 0, 2),
            ("A", 2, 5),
            ("idle", 5, 10),
            ("B", 10, 12),
            ("idle", 12, 20),
            ("C", 20, 21)
        ]
    );
    assert_eq!(
        (run.aggregates.busy_time, run.aggregates.idle_time),
        (6, 15)
    );
    let huge_gap = execute(&workload(&[("A", 1, 1), ("B", MAX_SAFE_INTEGER - 1, 1)]));
    assert_eq!(huge_gap.final_time, MAX_SAFE_INTEGER);
    assert_eq!(huge_gap.trace.as_ref().unwrap().events.len(), 6);
    assert_eq!(
        execute(&workload(&[("P", 0, MAX_SAFE_INTEGER)])).final_time,
        MAX_SAFE_INTEGER
    );
}

#[test]
fn general_entry_point_preserves_fcfs_and_strict_compatibility_wrappers() {
    let mut input = workload(&[("long", 0, 4), ("short", 0, 1)]);
    for mode in [CpuOutputMode::Trace, CpuOutputMode::Summary] {
        assert_eq!(
            execute_fcfs_with_options(&input, options(mode)),
            Err(ExecutionError::UnsupportedAlgorithm {
                algorithm: Algorithm::Sjf {}
            })
        );
    }
    assert!(execute_fcfs(&input).is_err());
    input.algorithm = Algorithm::Fcfs {};
    let run = execute(&input);
    assert_eq!(intervals(&run), vec![("long", 0, 4), ("short", 4, 5)]);
    for mode in [CpuOutputMode::Trace, CpuOutputMode::Summary] {
        assert_eq!(
            execute_cpu(&input, options(mode)),
            execute_fcfs_with_options(&input, options(mode))
        );
    }
}

#[test]
fn invalid_inputs_overhead_unsupported_algorithms_and_timestamp_overflow() {
    let mut invalid = workload(&[("", 0, 0), ("", MAX_SAFE_INTEGER + 1, 1)]);
    invalid.context_switch_overhead = 1;
    let expected = ExecutionError::InvalidInput {
        errors: invalid.validate().unwrap_err(),
    };
    let mut cases = vec![(invalid, expected)];
    {
        let algorithm = Algorithm::Mlfq {
            time_quantums: vec![1],
            priority_boost_interval: Some(10),
        };
        let mut input = workload(&[]);
        input.algorithm = algorithm.clone();
        assert_eq!(input.validate(), Ok(()));
        cases.push((
            input,
            ExecutionError::UnsupportedPriorityBoost {
                priority_boost_interval: 10,
            },
        ));
    }
    cases.push((
        workload(&[("P", MAX_SAFE_INTEGER, 1)]),
        ExecutionError::TimestampOverflow {
            process_id: "P".into(),
            start: MAX_SAFE_INTEGER,
            cpu_burst: 1,
        },
    ));
    cases.push((
        workload(&[("A", 1, MAX_SAFE_INTEGER - 1), ("B", 2, 1)]),
        ExecutionError::TimestampOverflow {
            process_id: "B".into(),
            start: MAX_SAFE_INTEGER,
            cpu_burst: 1,
        },
    ));
    for (input, expected) in cases {
        for mode in [CpuOutputMode::Trace, CpuOutputMode::Summary] {
            assert_eq!(execute_cpu(&input, options(mode)), Err(expected.clone()));
        }
    }
}
