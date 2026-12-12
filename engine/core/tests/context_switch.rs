use kernellab_core::scheduling::{
    AggregateMetrics, Algorithm, CpuEvent, CpuExecutionOptions, CpuExecutionResult, CpuInterval,
    CpuOutputMode, CpuWorkload, ExecutionError, LatencyMetrics, MAX_SAFE_INTEGER, ProcessInput,
    ProcessMetrics, execute_cpu, execute_fcfs,
};
use serde_json::json;

fn policies() -> [Algorithm; 4] {
    [
        Algorithm::Fcfs {},
        Algorithm::Sjf {},
        Algorithm::Srtf {},
        Algorithm::RoundRobin { time_quantum: 2 },
    ]
}

fn workload(algorithm: Algorithm, overhead: u64, processes: &[(&str, u64, u64)]) -> CpuWorkload {
    CpuWorkload {
        processes: processes
            .iter()
            .map(|&(id, arrival_time, cpu_burst)| ProcessInput {
                id: id.into(),
                arrival_time,
                cpu_burst,
            })
            .collect(),
        algorithm,
        context_switch_overhead: overhead,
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
    let (mut busy, mut idle, mut switching, mut changes) = (0_u64, 0_u64, 0_u64, 0_u64);
    let mut previous: Option<&str> = None;
    let mut clock = 0;
    for interval in &history.intervals {
        let (start, end) = match interval {
            CpuInterval::Execution {
                process_id,
                start,
                end,
            } => {
                if previous.is_some_and(|id| id != process_id) {
                    changes += 1;
                }
                previous = Some(process_id);
                busy += end - start;
                (*start, *end)
            }
            CpuInterval::Idle { start, end } => {
                previous = None;
                idle += end - start;
                (*start, *end)
            }
            CpuInterval::ContextSwitch { start, end } => {
                switching += end - start;
                (*start, *end)
            }
        };
        assert_eq!(start, clock);
        assert!(start < end);
        clock = end;
    }
    let aggregates = &trace.aggregates;
    assert_eq!(clock, trace.final_time);
    assert_eq!(
        (busy, idle, switching, changes),
        (
            aggregates.busy_time,
            aggregates.idle_time,
            aggregates.context_switch_time,
            aggregates.context_switch_count
        )
    );
    assert_eq!(
        busy.checked_add(idle)
            .and_then(|time| time.checked_add(switching)),
        Some(trace.final_time)
    );
    assert_eq!(aggregates.completed_processes, trace.metrics.len() as u64);
    if trace.final_time > 0 {
        assert_eq!(
            aggregates.cpu_utilization,
            busy as f64 / trace.final_time as f64
        );
        assert_eq!(
            aggregates.throughput,
            trace.metrics.len() as f64 / trace.final_time as f64
        );
    }
    let starts = history
        .events
        .iter()
        .filter(|event| matches!(event, CpuEvent::ContextSwitchStart { .. }))
        .count();
    let ends = history
        .events
        .iter()
        .filter(|event| matches!(event, CpuEvent::ContextSwitchEnd { .. }))
        .count();
    assert_eq!(starts, ends);
    assert_eq!(
        starts as u64,
        if input.context_switch_overhead == 0 {
            0
        } else {
            changes
        }
    );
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
    for result in [&trace, &summary] {
        assert_eq!(
            serde_json::from_str::<CpuExecutionResult>(&serde_json::to_string(result).unwrap())
                .unwrap(),
            *result
        );
    }
    assert_eq!(
        execute_cpu(input, options(CpuOutputMode::Trace)).unwrap(),
        trace
    );
    assert_eq!(
        execute_cpu(input, options(CpuOutputMode::Summary)).unwrap(),
        summary
    );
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
            CpuInterval::ContextSwitch { start, end } => ("switch", *start, *end),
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
fn known_fcfs_case_has_separate_switch_time_and_correct_latencies() {
    let input = workload(Algorithm::Fcfs {}, 1, &[("P1", 0, 3), ("P2", 1, 2)]);
    let run = execute(&input);
    assert_eq!(
        intervals(&run),
        vec![("P1", 0, 3), ("switch", 3, 4), ("P2", 4, 6)]
    );
    assert_eq!(
        serde_json::to_value(&run.trace.as_ref().unwrap().events).unwrap(),
        json!([
            {"type":"arrival","processId":"P1","time":0},
            {"type":"dispatch","processId":"P1","time":0},
            {"type":"arrival","processId":"P2","time":1},
            {"type":"completion","processId":"P1","time":3},
            {"type":"contextSwitchStart","fromProcessId":"P1","time":3},
            {"type":"contextSwitchEnd","time":4},
            {"type":"dispatch","processId":"P2","time":4},
            {"type":"completion","processId":"P2","time":6}
        ])
    );
    assert_eq!(
        run.metrics[1],
        ProcessMetrics {
            process_id: "P2".into(),
            completion_time: 6,
            turnaround_time: 5,
            waiting_time: 3,
            response_time: 3
        }
    );
    assert_eq!(
        run.aggregates,
        AggregateMetrics {
            completed_processes: 2,
            total_duration: 6,
            busy_time: 5,
            idle_time: 0,
            context_switch_time: 1,
            context_switch_count: 1,
            cpu_utilization: 5.0 / 6.0,
            throughput: 2.0 / 6.0,
            waiting: latency(1.5, 0, 3),
            turnaround: latency(4.0, 3, 5),
            response: latency(1.5, 0, 3),
        }
    );
    let legacy = execute_fcfs(&input).unwrap();
    assert_eq!(legacy.aggregates, run.aggregates);
    assert_eq!(legacy.events, run.trace.unwrap().events);
}

#[test]
fn initial_dispatch_idle_gaps_final_completion_and_lone_slices_are_free() {
    for policy in policies() {
        for processes in [vec![], vec![("P", 5, 5)], vec![("A", 2, 1), ("B", 10, 1)]] {
            let run = execute(&workload(policy.clone(), MAX_SAFE_INTEGER, &processes));
            assert_eq!(run.aggregates.context_switch_count, 0);
            assert_eq!(run.aggregates.context_switch_time, 0);
        }
    }
    let lone = execute(&workload(
        Algorithm::RoundRobin { time_quantum: 2 },
        7,
        &[("P", 0, 6)],
    ));
    assert_eq!(
        intervals(&lone),
        vec![("P", 0, 2), ("P", 2, 4), ("P", 4, 6)]
    );
    assert_eq!(lone.aggregates.context_switch_count, 0);
}

#[test]
fn zero_overhead_counts_direct_changes_without_adding_trace_entries() {
    for policy in policies() {
        for arrival in [0, 1] {
            for overhead in [0, 2] {
                let run = execute(&workload(
                    policy.clone(),
                    overhead,
                    &[("A", 0, 1), ("B", arrival, 1)],
                ));
                assert_eq!(run.aggregates.context_switch_count, 1);
                assert_eq!(run.aggregates.context_switch_time, overhead);
                assert_eq!(run.final_time, 2 + overhead);
                if overhead == 0 {
                    assert_eq!(intervals(&run), vec![("A", 0, 1), ("B", 1, 2)]);
                } else {
                    assert_eq!(
                        intervals(&run),
                        vec![("A", 0, 1), ("switch", 1, 3), ("B", 3, 4)]
                    );
                }
                if arrival == 1 {
                    let mut expected = vec![
                        json!({"type":"completion","processId":"A","time":1}),
                        json!({"type":"arrival","processId":"B","time":1}),
                    ];
                    expected.push(if overhead == 0 {
                        json!({"type":"dispatch","processId":"B","time":1})
                    } else {
                        json!({"type":"contextSwitchStart","fromProcessId":"A","time":1})
                    });
                    assert_eq!(events_at(&run, 1), expected);
                }
            }
        }
    }
}

#[test]
fn fifo_arrivals_during_switching_and_at_switch_end_keep_queue_order() {
    for policy in [
        Algorithm::Fcfs {},
        Algorithm::RoundRobin { time_quantum: 10 },
    ] {
        let run = execute(&workload(
            policy,
            3,
            &[("P1", 0, 1), ("B", 0, 5), ("C", 2, 1), ("D", 4, 1)],
        ));
        assert_eq!(
            intervals(&run),
            vec![
                ("P1", 0, 1),
                ("switch", 1, 4),
                ("B", 4, 9),
                ("switch", 9, 12),
                ("C", 12, 13),
                ("switch", 13, 16),
                ("D", 16, 17)
            ]
        );
        assert_eq!(
            events_at(&run, 2),
            vec![json!({"type":"arrival","processId":"C","time":2})]
        );
        assert_eq!(
            events_at(&run, 4),
            vec![
                json!({"type":"contextSwitchEnd","time":4}),
                json!({"type":"arrival","processId":"D","time":4}),
                json!({"type":"dispatch","processId":"B","time":4})
            ]
        );
        assert_eq!(run.aggregates.context_switch_count, 3);
    }
}

#[test]
fn shortest_job_policies_reconsider_selection_after_all_switch_arrivals() {
    for policy in [Algorithm::Sjf {}, Algorithm::Srtf {}] {
        let run = execute(&workload(
            policy,
            3,
            &[("P1", 0, 1), ("B", 0, 6), ("C", 2, 2), ("D", 4, 1)],
        ));
        assert_eq!(
            intervals(&run),
            vec![
                ("P1", 0, 1),
                ("switch", 1, 4),
                ("D", 4, 5),
                ("switch", 5, 8),
                ("C", 8, 10),
                ("switch", 10, 13),
                ("B", 13, 19)
            ]
        );
        assert_eq!(
            events_at(&run, 4),
            vec![
                json!({"type":"contextSwitchEnd","time":4}),
                json!({"type":"arrival","processId":"D","time":4}),
                json!({"type":"dispatch","processId":"D","time":4})
            ]
        );
        assert_eq!(
            (
                run.aggregates.context_switch_count,
                run.aggregates.context_switch_time
            ),
            (3, 9)
        );
        assert_eq!(run.metrics[1].response_time, 13);
    }
}

#[test]
fn srtf_requeues_outgoing_before_switching_and_preserves_remaining_bursts() {
    let run = execute(&workload(
        Algorithm::Srtf {},
        2,
        &[("A", 0, 8), ("B", 1, 4), ("C", 2, 1)],
    ));
    assert_eq!(
        intervals(&run),
        vec![
            ("A", 0, 1),
            ("switch", 1, 3),
            ("C", 3, 4),
            ("switch", 4, 6),
            ("B", 6, 10),
            ("switch", 10, 12),
            ("A", 12, 19)
        ]
    );
    assert_eq!(
        events_at(&run, 1),
        vec![
            json!({"type":"arrival","processId":"B","time":1}),
            json!({"type":"preemption","processId":"A","time":1,"remainingTime":7}),
            json!({"type":"contextSwitchStart","fromProcessId":"A","time":1})
        ]
    );
    assert_eq!(
        run.metrics,
        vec![
            ProcessMetrics {
                process_id: "A".into(),
                completion_time: 19,
                turnaround_time: 19,
                waiting_time: 11,
                response_time: 0
            },
            ProcessMetrics {
                process_id: "B".into(),
                completion_time: 10,
                turnaround_time: 9,
                waiting_time: 5,
                response_time: 5
            },
            ProcessMetrics {
                process_id: "C".into(),
                completion_time: 4,
                turnaround_time: 2,
                waiting_time: 1,
                response_time: 1
            },
        ]
    );
}

#[test]
fn round_robin_rotation_starts_each_quantum_at_actual_dispatch() {
    let run = execute(&workload(
        Algorithm::RoundRobin { time_quantum: 2 },
        1,
        &[("P1", 0, 5), ("P2", 1, 3), ("P3", 2, 1)],
    ));
    assert_eq!(
        intervals(&run),
        vec![
            ("P1", 0, 2),
            ("switch", 2, 3),
            ("P2", 3, 5),
            ("switch", 5, 6),
            ("P3", 6, 7),
            ("switch", 7, 8),
            ("P1", 8, 10),
            ("switch", 10, 11),
            ("P2", 11, 12),
            ("switch", 12, 13),
            ("P1", 13, 14)
        ]
    );
    assert_eq!(
        events_at(&run, 2),
        vec![
            json!({"type":"arrival","processId":"P3","time":2}),
            json!({"type":"quantumExpiration","processId":"P1","time":2,"remainingTime":3}),
            json!({"type":"contextSwitchStart","fromProcessId":"P1","time":2})
        ]
    );
    assert_eq!(
        events_at(&run, 5),
        vec![
            json!({"type":"quantumExpiration","processId":"P2","time":5,"remainingTime":1}),
            json!({"type":"contextSwitchStart","fromProcessId":"P2","time":5})
        ]
    );
    assert_eq!(
        (
            run.aggregates.context_switch_count,
            run.aggregates.context_switch_time
        ),
        (5, 5)
    );
    assert_eq!(
        run.metrics[1],
        ProcessMetrics {
            process_id: "P2".into(),
            completion_time: 12,
            turnaround_time: 11,
            waiting_time: 8,
            response_time: 2
        }
    );
}

#[test]
fn safe_integer_switch_boundaries_large_overhead_and_overflow() {
    for policy in policies() {
        let safe = execute(&workload(
            policy.clone(),
            2,
            &[
                ("A", MAX_SAFE_INTEGER - 4, 1),
                ("B", MAX_SAFE_INTEGER - 4, 1),
            ],
        ));
        assert_eq!(safe.final_time, MAX_SAFE_INTEGER);
        let large = execute(&workload(
            policy.clone(),
            MAX_SAFE_INTEGER - 2,
            &[("A", 0, 1), ("B", 0, 1)],
        ));
        assert_eq!(large.final_time, MAX_SAFE_INTEGER);
        assert_eq!(large.aggregates.context_switch_time, MAX_SAFE_INTEGER - 2);
        let switch_overflow = workload(
            policy.clone(),
            2,
            &[
                ("A", MAX_SAFE_INTEGER - 2, 1),
                ("B", MAX_SAFE_INTEGER - 2, 1),
            ],
        );
        let execution_overflow = workload(
            policy,
            2,
            &[
                ("A", MAX_SAFE_INTEGER - 3, 1),
                ("B", MAX_SAFE_INTEGER - 3, 1),
            ],
        );
        for (input, expected) in [
            (
                switch_overflow,
                ExecutionError::ContextSwitchOverflow {
                    start: MAX_SAFE_INTEGER - 1,
                    context_switch_overhead: 2,
                },
            ),
            (
                execution_overflow,
                ExecutionError::TimestampOverflow {
                    process_id: "B".into(),
                    start: MAX_SAFE_INTEGER,
                    cpu_burst: 1,
                },
            ),
        ] {
            assert_eq!(input.validate(), Ok(()));
            for mode in [CpuOutputMode::Trace, CpuOutputMode::Summary] {
                assert_eq!(execute_cpu(&input, options(mode)), Err(expected.clone()));
            }
            assert_eq!(
                serde_json::from_str::<ExecutionError>(&serde_json::to_string(&expected).unwrap())
                    .unwrap(),
                expected
            );
        }
    }
}
