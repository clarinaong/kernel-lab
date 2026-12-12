use kernellab_core::scheduling::{
    AggregateMetrics, Algorithm, CpuEvent, CpuExecutionOptions, CpuExecutionResult, CpuInterval,
    CpuOutputMode, CpuWorkload, ExecutionError, LatencyMetrics, MAX_SAFE_INTEGER, ProcessInput,
    ProcessMetrics, execute_cpu,
};
use serde_json::json;

fn workload(quantum: u64, processes: &[(&str, u64, u64)]) -> CpuWorkload {
    CpuWorkload {
        processes: processes
            .iter()
            .map(|&(id, arrival_time, cpu_burst)| ProcessInput {
                id: id.into(),
                arrival_time,
                cpu_burst,
            })
            .collect(),
        algorithm: Algorithm::RoundRobin {
            time_quantum: quantum,
        },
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
    let history = trace.trace.as_ref().unwrap();
    assert!(
        !history
            .events
            .iter()
            .any(|event| matches!(event, CpuEvent::Preemption { .. }))
    );
    for (process, metric) in input.processes.iter().zip(&trace.metrics) {
        assert_eq!(metric.process_id, process.id);
        assert_eq!(
            metric.turnaround_time,
            metric.completion_time - process.arrival_time
        );
        assert_eq!(
            metric.waiting_time,
            metric.turnaround_time - process.cpu_burst
        );
        let first = history
            .events
            .iter()
            .find_map(|event| match event {
                CpuEvent::Dispatch { process_id, time } if process_id == &process.id => Some(*time),
                _ => None,
            })
            .unwrap();
        assert_eq!(metric.response_time, first - process.arrival_time);
        let executed: u64 = history
            .intervals
            .iter()
            .filter_map(|interval| match interval {
                CpuInterval::Execution {
                    process_id,
                    start,
                    end,
                } if process_id == &process.id => Some(end - start),
                _ => None,
            })
            .sum();
        assert_eq!(executed, process.cpu_burst);
    }
    for interval in &history.intervals {
        let (CpuInterval::Execution { start, end, .. } | CpuInterval::Idle { start, end }) =
            interval;
        assert!(start < end);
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
        })
        .collect()
}

fn events_at(run: &CpuExecutionResult, time: u64) -> Vec<serde_json::Value> {
    let encoded = serde_json::to_value(&run.trace.as_ref().unwrap().events).unwrap();
    encoded
        .as_array()
        .unwrap()
        .iter()
        .filter(|event| event["time"] == time)
        .cloned()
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
fn known_case_has_fifo_slices_boundary_order_and_correct_metrics() {
    let run = execute(&workload(2, &[("P1", 0, 5), ("P2", 1, 3), ("P3", 2, 1)]));
    assert_eq!(
        intervals(&run),
        vec![
            ("P1", 0, 2),
            ("P2", 2, 4),
            ("P3", 4, 5),
            ("P1", 5, 7),
            ("P2", 7, 8),
            ("P1", 8, 9)
        ]
    );
    assert_eq!(
        serde_json::to_value(&run.trace.as_ref().unwrap().events).unwrap(),
        json!([
            {"type":"arrival", "processId":"P1", "time":0},
            {"type":"dispatch", "processId":"P1", "time":0},
            {"type":"arrival", "processId":"P2", "time":1},
            {"type":"arrival", "processId":"P3", "time":2},
            {"type":"quantumExpiration", "processId":"P1", "time":2, "remainingTime":3},
            {"type":"dispatch", "processId":"P2", "time":2},
            {"type":"quantumExpiration", "processId":"P2", "time":4, "remainingTime":1},
            {"type":"dispatch", "processId":"P3", "time":4},
            {"type":"completion", "processId":"P3", "time":5},
            {"type":"dispatch", "processId":"P1", "time":5},
            {"type":"quantumExpiration", "processId":"P1", "time":7, "remainingTime":1},
            {"type":"dispatch", "processId":"P2", "time":7},
            {"type":"completion", "processId":"P2", "time":8},
            {"type":"dispatch", "processId":"P1", "time":8},
            {"type":"completion", "processId":"P1", "time":9}
        ])
    );
    assert_eq!(
        run.metrics,
        vec![
            ProcessMetrics {
                process_id: "P1".into(),
                completion_time: 9,
                turnaround_time: 9,
                waiting_time: 4,
                response_time: 0
            },
            ProcessMetrics {
                process_id: "P2".into(),
                completion_time: 8,
                turnaround_time: 7,
                waiting_time: 4,
                response_time: 1
            },
            ProcessMetrics {
                process_id: "P3".into(),
                completion_time: 5,
                turnaround_time: 3,
                waiting_time: 2,
                response_time: 2
            },
        ]
    );
    assert_eq!(
        run.aggregates,
        AggregateMetrics {
            completed_processes: 3,
            total_duration: 9,
            busy_time: 9,
            idle_time: 0,
            cpu_utilization: 1.0,
            throughput: 3.0 / 9.0,
            waiting: latency(10.0 / 3.0, 4, 4),
            turnaround: latency(19.0 / 3.0, 7, 9),
            response: latency(1.0, 1, 2),
        }
    );
}

#[test]
fn empty_workload_and_quantum_shorter_equal_or_longer_than_burst() {
    let empty = execute(&workload(2, &[]));
    assert_eq!(empty.final_time, 0);
    assert!(empty.metrics.is_empty());
    assert_eq!(empty.aggregates, AggregateMetrics::default());
    assert!(empty.trace.as_ref().unwrap().events.is_empty());
    assert!(intervals(&empty).is_empty());
    for quantum in [2, 5, 8] {
        let run = execute(&workload(quantum, &[(" P α ", 0, 5)]));
        assert_eq!(
            run.metrics,
            vec![ProcessMetrics {
                process_id: " P α ".into(),
                completion_time: 5,
                turnaround_time: 5,
                waiting_time: 0,
                response_time: 0,
            }]
        );
        let expirations: Vec<_> = run
            .trace
            .as_ref()
            .unwrap()
            .events
            .iter()
            .filter_map(|event| match event {
                CpuEvent::QuantumExpiration {
                    time,
                    remaining_time,
                    ..
                } => Some((*time, *remaining_time)),
                _ => None,
            })
            .collect();
        if quantum == 2 {
            assert_eq!(
                intervals(&run),
                vec![(" P α ", 0, 2), (" P α ", 2, 4), (" P α ", 4, 5)]
            );
            assert_eq!(expirations, vec![(2, 3), (4, 1)]);
            for (time, remaining) in [(2, 3), (4, 1)] {
                assert_eq!(
                    events_at(&run, time),
                    vec![
                        json!({"type":"quantumExpiration", "processId":" P α ", "time":time, "remainingTime":remaining}),
                        json!({"type":"dispatch", "processId":" P α ", "time":time}),
                    ]
                );
            }
        } else {
            assert_eq!(intervals(&run), vec![(" P α ", 0, 5)]);
            assert!(expirations.is_empty());
        }
    }
}

#[test]
fn simultaneous_arrivals_use_input_order_and_fifo_rotation() {
    let run = execute(&workload(1, &[("Z", 0, 3), ("A", 0, 1), ("M", 0, 2)]));
    assert_eq!(
        intervals(&run),
        vec![
            ("Z", 0, 1),
            ("A", 1, 2),
            ("M", 2, 3),
            ("Z", 3, 4),
            ("M", 4, 5),
            ("Z", 5, 6)
        ]
    );
    assert_eq!(
        events_at(&run, 0),
        vec![
            json!({"type":"arrival", "processId":"Z", "time":0}),
            json!({"type":"arrival", "processId":"A", "time":0}),
            json!({"type":"arrival", "processId":"M", "time":0}),
            json!({"type":"dispatch", "processId":"Z", "time":0}),
        ]
    );
}

#[test]
fn arrivals_during_a_slice_do_not_preempt_or_split_it() {
    let run = execute(&workload(4, &[("A", 0, 6), ("B", 1, 1), ("C", 2, 1)]));
    assert_eq!(
        intervals(&run),
        vec![("A", 0, 4), ("B", 4, 5), ("C", 5, 6), ("A", 6, 8)]
    );
    assert_eq!(
        events_at(&run, 1),
        vec![json!({"type":"arrival", "processId":"B", "time":1})]
    );
    assert_eq!(
        events_at(&run, 2),
        vec![json!({"type":"arrival", "processId":"C", "time":2})]
    );
}

#[test]
fn boundary_arrivals_precede_expiration_requeueing() {
    // Deliberately unsorted input; boundary ties must still follow input order.
    let run = execute(&workload(2, &[("Z", 2, 1), ("A", 0, 3), ("B", 2, 1)]));
    assert_eq!(
        intervals(&run),
        vec![("A", 0, 2), ("Z", 2, 3), ("B", 3, 4), ("A", 4, 5)]
    );
    assert_eq!(
        events_at(&run, 2),
        vec![
            json!({"type":"arrival", "processId":"Z", "time":2}),
            json!({"type":"arrival", "processId":"B", "time":2}),
            json!({"type":"quantumExpiration", "processId":"A", "time":2, "remainingTime":1}),
            json!({"type":"dispatch", "processId":"Z", "time":2}),
        ]
    );
}

#[test]
fn completion_at_quantum_boundary_suppresses_expiration() {
    let run = execute(&workload(2, &[("A", 0, 2), ("B", 2, 1), ("C", 2, 1)]));
    assert_eq!(intervals(&run), vec![("A", 0, 2), ("B", 2, 3), ("C", 3, 4)]);
    assert_eq!(
        events_at(&run, 2),
        vec![
            json!({"type":"completion", "processId":"A", "time":2}),
            json!({"type":"arrival", "processId":"B", "time":2}),
            json!({"type":"arrival", "processId":"C", "time":2}),
            json!({"type":"dispatch", "processId":"B", "time":2}),
        ]
    );
    assert!(
        !run.trace
            .as_ref()
            .unwrap()
            .events
            .iter()
            .any(|event| matches!(event, CpuEvent::QuantumExpiration { .. }))
    );
}

#[test]
fn initial_idle_time_idle_gaps_and_safe_integer_boundaries() {
    let run = execute(&workload(2, &[("B", 10, 1), ("A", 3, 3)]));
    assert_eq!(
        intervals(&run),
        vec![
            ("idle", 0, 3),
            ("A", 3, 5),
            ("A", 5, 6),
            ("idle", 6, 10),
            ("B", 10, 11)
        ]
    );
    assert_eq!((run.aggregates.busy_time, run.aggregates.idle_time), (4, 7));
    // Adding a full quantum here would exceed the safe timestamp limit unnecessarily.
    let short = execute(&workload(
        MAX_SAFE_INTEGER,
        &[("P", MAX_SAFE_INTEGER - 1, 1)],
    ));
    assert_eq!(short.final_time, MAX_SAFE_INTEGER);
    assert_eq!(short.metrics[0].waiting_time, 0);
    let full = execute(&workload(MAX_SAFE_INTEGER, &[("P", 0, MAX_SAFE_INTEGER)]));
    assert_eq!(full.final_time, MAX_SAFE_INTEGER);
    let final_slices = execute(&workload(2, &[("P", MAX_SAFE_INTEGER - 5, 5)]));
    assert_eq!(final_slices.final_time, MAX_SAFE_INTEGER);
}

#[test]
fn invalid_quantum_overhead_mlfq_and_timestamp_overflow_errors() {
    for quantum in [0, MAX_SAFE_INTEGER + 1] {
        for processes in [vec![], vec![("P", 0, 1)]] {
            let input = workload(quantum, &processes);
            let expected = ExecutionError::InvalidInput {
                errors: input.validate().unwrap_err(),
            };
            for mode in [CpuOutputMode::Trace, CpuOutputMode::Summary] {
                assert_eq!(execute_cpu(&input, options(mode)), Err(expected.clone()));
            }
        }
    }
    let mut cases = Vec::new();
    for overhead in [1, MAX_SAFE_INTEGER] {
        let mut input = workload(2, &[]);
        input.context_switch_overhead = overhead;
        cases.push((
            input,
            ExecutionError::UnsupportedContextSwitchOverhead {
                context_switch_overhead: overhead,
            },
        ));
    }
    let mut mlfq = workload(2, &[]);
    mlfq.algorithm = Algorithm::Mlfq {
        time_quantums: vec![1, 2],
        priority_boost_interval: None,
    };
    cases.push((
        mlfq.clone(),
        ExecutionError::UnsupportedAlgorithm {
            algorithm: mlfq.algorithm,
        },
    ));
    for (input, expected) in cases {
        for mode in [CpuOutputMode::Trace, CpuOutputMode::Summary] {
            assert_eq!(execute_cpu(&input, options(mode)), Err(expected.clone()));
        }
    }
    for input in [
        workload(MAX_SAFE_INTEGER, &[("P", MAX_SAFE_INTEGER, 1)]),
        workload(2, &[("P", MAX_SAFE_INTEGER - 3, 4)]),
    ] {
        let trace = execute_cpu(&input, options(CpuOutputMode::Trace)).unwrap_err();
        assert!(matches!(trace, ExecutionError::TimestampOverflow { .. }));
        assert_eq!(
            execute_cpu(&input, options(CpuOutputMode::Summary)),
            Err(trace)
        );
    }
}
