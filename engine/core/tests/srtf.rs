use kernellab_core::scheduling::{
    AggregateMetrics, Algorithm, CpuEvent, CpuExecutionOptions, CpuExecutionResult, CpuInterval,
    CpuOutputMode, CpuWorkload, ExecutionError, LatencyMetrics, MAX_SAFE_INTEGER, ProcessInput,
    ProcessMetrics, execute_cpu,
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
        algorithm: Algorithm::Srtf {},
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
    let history = trace.trace.as_ref().unwrap();
    assert_eq!(trace.metrics.len(), input.processes.len());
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
    for result in [&trace, &summary] {
        assert_eq!(
            serde_json::from_str::<CpuExecutionResult>(&serde_json::to_string(result).unwrap())
                .unwrap(),
            *result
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

fn latency(mean: f64, p50: u64, p95: u64) -> LatencyMetrics {
    LatencyMetrics {
        mean: Some(mean),
        p50: Some(p50),
        p95: Some(p95),
    }
}

#[test]
fn known_case_preempts_and_resumes_with_correct_metrics_and_events() {
    let run = execute(&workload(&[("P1", 0, 8), ("P2", 1, 4), ("P3", 2, 2)]));
    assert_eq!(
        intervals(&run),
        vec![
            ("P1", 0, 1),
            ("P2", 1, 2),
            ("P3", 2, 4),
            ("P2", 4, 7),
            ("P1", 7, 14)
        ]
    );
    assert_eq!(
        serde_json::to_value(&run.trace.as_ref().unwrap().events).unwrap(),
        json!([
            {"type":"arrival", "processId":"P1", "time":0},
            {"type":"dispatch", "processId":"P1", "time":0},
            {"type":"arrival", "processId":"P2", "time":1},
            {"type":"preemption", "processId":"P1", "time":1, "remainingTime":7},
            {"type":"dispatch", "processId":"P2", "time":1},
            {"type":"arrival", "processId":"P3", "time":2},
            {"type":"preemption", "processId":"P2", "time":2, "remainingTime":3},
            {"type":"dispatch", "processId":"P3", "time":2},
            {"type":"completion", "processId":"P3", "time":4},
            {"type":"dispatch", "processId":"P2", "time":4},
            {"type":"completion", "processId":"P2", "time":7},
            {"type":"dispatch", "processId":"P1", "time":7},
            {"type":"completion", "processId":"P1", "time":14}
        ])
    );
    assert_eq!(
        run.metrics,
        vec![
            ProcessMetrics {
                process_id: "P1".into(),
                completion_time: 14,
                turnaround_time: 14,
                waiting_time: 6,
                response_time: 0
            },
            ProcessMetrics {
                process_id: "P2".into(),
                completion_time: 7,
                turnaround_time: 6,
                waiting_time: 2,
                response_time: 0
            },
            ProcessMetrics {
                process_id: "P3".into(),
                completion_time: 4,
                turnaround_time: 2,
                waiting_time: 0,
                response_time: 0
            },
        ]
    );
    assert_eq!(
        run.aggregates,
        AggregateMetrics {
            completed_processes: 3,
            total_duration: 14,
            busy_time: 14,
            idle_time: 0,
            cpu_utilization: 1.0,
            throughput: 3.0 / 14.0,
            waiting: latency(8.0 / 3.0, 2, 6),
            turnaround: latency(22.0 / 3.0, 6, 14),
            response: latency(0.0, 0, 0),
        }
    );
}

#[test]
fn empty_single_idle_and_huge_gap_workloads() {
    let empty = execute(&workload(&[]));
    assert_eq!(empty.final_time, 0);
    assert!(empty.metrics.is_empty());
    assert!(intervals(&empty).is_empty());
    assert!(empty.trace.as_ref().unwrap().events.is_empty());
    assert_eq!(empty.aggregates, AggregateMetrics::default());
    assert_eq!(
        intervals(&execute(&workload(&[(" P α ", 0, 4)]))),
        vec![(" P α ", 0, 4)]
    );
    let idle = execute(&workload(&[("B", 10, 2), ("A", 2, 3)]));
    assert_eq!(
        intervals(&idle),
        vec![("idle", 0, 2), ("A", 2, 5), ("idle", 5, 10), ("B", 10, 12)]
    );
    let huge = execute(&workload(&[("A", 1, 1), ("B", MAX_SAFE_INTEGER - 1, 1)]));
    assert_eq!(huge.final_time, MAX_SAFE_INTEGER);
    assert_eq!(huge.trace.as_ref().unwrap().events.len(), 6);
    let boundary = execute(&workload(&[
        ("A", MAX_SAFE_INTEGER - 5, 4),
        ("B", MAX_SAFE_INTEGER - 4, 1),
    ]));
    assert_eq!(boundary.final_time, MAX_SAFE_INTEGER);
}

#[test]
fn simultaneous_arrivals_and_ready_ties_are_deterministic() {
    let run = execute(&workload(&[("Z", 0, 3), ("first", 0, 1), ("second", 0, 1)]));
    assert_eq!(
        intervals(&run),
        vec![("first", 0, 1), ("second", 1, 2), ("Z", 2, 5)]
    );
    let arrival_tie = execute(&workload(&[
        ("later", 1, 3),
        ("earlier", 0, 3),
        ("runner", 0, 1),
    ]));
    assert_eq!(
        intervals(&arrival_tie),
        vec![("runner", 0, 1), ("earlier", 1, 4), ("later", 4, 7)]
    );
}

#[test]
fn equal_or_longer_remaining_time_does_not_preempt_or_split_intervals() {
    let run = execute(&workload(&[
        ("runner", 0, 5),
        ("equal", 2, 3),
        ("longer", 3, 10),
    ]));
    assert_eq!(
        intervals(&run),
        vec![("runner", 0, 5), ("equal", 5, 8), ("longer", 8, 18)]
    );
    assert!(
        !run.trace
            .as_ref()
            .unwrap()
            .events
            .iter()
            .any(|event| matches!(event, CpuEvent::Preemption { .. }))
    );
}

#[test]
fn arrival_batch_precedes_one_preemption_and_the_shortest_dispatch() {
    let run = execute(&workload(&[
        ("long", 0, 10),
        ("medium", 2, 3),
        ("first", 2, 1),
        ("second", 2, 1),
    ]));
    assert_eq!(
        intervals(&run),
        vec![
            ("long", 0, 2),
            ("first", 2, 3),
            ("second", 3, 4),
            ("medium", 4, 7),
            ("long", 7, 15)
        ]
    );
    let encoded = serde_json::to_value(&run.trace.as_ref().unwrap().events).unwrap();
    let batch: Vec<_> = encoded
        .as_array()
        .unwrap()
        .iter()
        .filter(|event| event["time"] == 2)
        .cloned()
        .collect();
    assert_eq!(
        batch,
        vec![
            json!({"type":"arrival", "processId":"medium", "time":2}),
            json!({"type":"arrival", "processId":"first", "time":2}),
            json!({"type":"arrival", "processId":"second", "time":2}),
            json!({"type":"preemption", "processId":"long", "time":2, "remainingTime":8}),
            json!({"type":"dispatch", "processId":"first", "time":2}),
        ]
    );
}

#[test]
fn repeated_preemptions_preserve_first_dispatch_and_accumulate_ready_wait() {
    let run = execute(&workload(&[
        ("A", 0, 10),
        ("B", 1, 1),
        ("C", 4, 1),
        ("D", 6, 1),
    ]));
    assert_eq!(
        intervals(&run),
        vec![
            ("A", 0, 1),
            ("B", 1, 2),
            ("A", 2, 4),
            ("C", 4, 5),
            ("A", 5, 6),
            ("D", 6, 7),
            ("A", 7, 13)
        ]
    );
    assert_eq!(
        run.metrics[0],
        ProcessMetrics {
            process_id: "A".into(),
            completion_time: 13,
            turnaround_time: 13,
            waiting_time: 3,
            response_time: 0
        }
    );
    let remaining: Vec<_> = run
        .trace
        .as_ref()
        .unwrap()
        .events
        .iter()
        .filter_map(|event| match event {
            CpuEvent::Preemption {
                process_id,
                remaining_time,
                ..
            } if process_id == "A" => Some(*remaining_time),
            _ => None,
        })
        .collect();
    assert_eq!(remaining, vec![9, 7, 6]);
}

#[test]
fn completion_precedes_same_time_arrivals_and_dispatch() {
    let run = execute(&workload(&[
        ("queued", 0, 5),
        ("runner", 0, 2),
        ("first", 2, 1),
        ("second", 2, 1),
    ]));
    assert_eq!(
        intervals(&run),
        vec![
            ("runner", 0, 2),
            ("first", 2, 3),
            ("second", 3, 4),
            ("queued", 4, 9)
        ]
    );
    let encoded = serde_json::to_value(&run.trace.as_ref().unwrap().events).unwrap();
    let batch: Vec<_> = encoded
        .as_array()
        .unwrap()
        .iter()
        .filter(|event| event["time"] == 2)
        .cloned()
        .collect();
    assert_eq!(
        batch,
        vec![
            json!({"type":"completion", "processId":"runner", "time":2}),
            json!({"type":"arrival", "processId":"first", "time":2}),
            json!({"type":"arrival", "processId":"second", "time":2}),
            json!({"type":"dispatch", "processId":"first", "time":2}),
        ]
    );
}

#[test]
fn validation_support_and_overflow_errors_match_in_both_modes() {
    let mut invalid = workload(&[("", 0, 0), ("", 0, 1)]);
    invalid.context_switch_overhead = 1;
    let expected = ExecutionError::InvalidInput {
        errors: invalid.validate().unwrap_err(),
    };
    let mut cases = vec![(invalid, expected)];
    for processes in [vec![], vec![("P", 0, 1)]] {
        let mut overhead = workload(&processes);
        overhead.context_switch_overhead = 1;
        cases.push((
            overhead,
            ExecutionError::UnsupportedContextSwitchOverhead {
                context_switch_overhead: 1,
            },
        ));
    }
    for algorithm in [
        Algorithm::RoundRobin { time_quantum: 1 },
        Algorithm::Mlfq {
            time_quantums: vec![1],
            priority_boost_interval: None,
        },
    ] {
        let mut input = workload(&[]);
        input.algorithm = algorithm.clone();
        assert_eq!(input.validate(), Ok(()));
        cases.push((input, ExecutionError::UnsupportedAlgorithm { algorithm }));
    }
    cases.push((
        workload(&[("P", MAX_SAFE_INTEGER, 1)]),
        ExecutionError::TimestampOverflow {
            process_id: "P".into(),
            start: MAX_SAFE_INTEGER,
            cpu_burst: 1,
        },
    ));
    for (input, expected) in cases {
        for mode in [CpuOutputMode::Trace, CpuOutputMode::Summary] {
            assert_eq!(execute_cpu(&input, options(mode)), Err(expected.clone()));
        }
    }
    let input = workload(&[("A", 1, MAX_SAFE_INTEGER - 1), ("B", 2, 1)]);
    let trace = execute_cpu(&input, options(CpuOutputMode::Trace)).unwrap_err();
    assert!(matches!(trace, ExecutionError::TimestampOverflow { .. }));
    assert_eq!(
        execute_cpu(&input, options(CpuOutputMode::Summary)),
        Err(trace)
    );
}
