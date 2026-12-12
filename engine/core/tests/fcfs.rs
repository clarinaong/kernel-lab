use kernellab_core::scheduling::{
    AggregateMetrics, Algorithm, CpuEvent, CpuInterval, CpuRun, CpuWorkload, ExecutionError,
    MAX_SAFE_INTEGER, ProcessInput, ProcessMetrics, execute_fcfs,
};
use serde::{Serialize, de::DeserializeOwned};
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

fn round_trip<T: Serialize + DeserializeOwned + PartialEq + std::fmt::Debug>(value: &T) {
    let encoded = serde_json::to_string(value).unwrap();
    assert_eq!(&serde_json::from_str::<T>(&encoded).unwrap(), value);
}

// Check metrics and their relationship to the unchanged trace for every successful case.
fn execute(input: &CpuWorkload) -> CpuRun {
    let run = execute_fcfs(input).unwrap();
    assert_eq!(run.metrics.len(), input.processes.len());
    for (process, metrics) in input.processes.iter().zip(&run.metrics) {
        assert_eq!(metrics.process_id, process.id);
        assert!(
            metrics.completion_time >= process.arrival_time.checked_add(process.cpu_burst).unwrap()
        );
        assert_eq!(
            metrics.turnaround_time,
            metrics.waiting_time.checked_add(process.cpu_burst).unwrap()
        );
        assert_eq!(metrics.waiting_time, metrics.response_time);
        assert_eq!(
            metrics.turnaround_time,
            metrics
                .completion_time
                .checked_sub(process.arrival_time)
                .unwrap()
        );
        for time in [
            metrics.completion_time,
            metrics.turnaround_time,
            metrics.waiting_time,
            metrics.response_time,
        ] {
            // All metrics are unsigned, so nonnegativity is enforced by their types.
            assert!(time <= MAX_SAFE_INTEGER);
        }
        let dispatch = process
            .arrival_time
            .checked_add(metrics.response_time)
            .unwrap();
        assert!(run.events.contains(&CpuEvent::Dispatch {
            process_id: process.id.clone(),
            time: dispatch
        }));
        assert!(run.events.contains(&CpuEvent::Completion {
            process_id: process.id.clone(),
            time: metrics.completion_time
        }));
        assert!(run.intervals.contains(&CpuInterval::Execution {
            process_id: process.id.clone(),
            start: dispatch,
            end: metrics.completion_time
        }));
        round_trip(metrics);
    }
    run
}

#[test]
fn empty_workload_ends_at_zero() {
    let run = execute(&workload(&[]));
    assert_eq!(
        run,
        CpuRun {
            events: vec![],
            intervals: vec![],
            metrics: vec![],
            aggregates: AggregateMetrics::default(),
            final_time: 0
        }
    );
    round_trip(&run);
}

#[test]
fn single_process_preserves_identifier_and_has_no_empty_intervals() {
    let run = execute(&workload(&[(" P α ", 0, 3)]));
    assert_eq!(
        serde_json::to_value(&run).unwrap(),
        json!({
            "events": [
                {"type":"arrival", "processId":" P α ", "time":0},
                {"type":"dispatch", "processId":" P α ", "time":0},
                {"type":"completion", "processId":" P α ", "time":3}
            ],
            "intervals": [{"type":"execution", "processId":" P α ", "start":0, "end":3}],
            "finalTime":3,
            "aggregates":{
                "completedProcesses":1,"totalDuration":3,"busyTime":3,"idleTime":0,
                "cpuUtilization":1.0,"throughput":1.0/3.0,
                "waiting":{"mean":0.0,"p50":0,"p95":0},
                "turnaround":{"mean":3.0,"p50":3,"p95":3},
                "response":{"mean":0.0,"p50":0,"p95":0}
            },
            "metrics":[{"processId":" P α ", "completionTime":3, "turnaroundTime":3, "waitingTime":0, "responseTime":0}]
        })
    );
    round_trip(&run);
}

#[test]
fn unsorted_arrivals_ties_nonpreemption_completion_boundary_and_idle_gaps() {
    // A arrives first; B/C arrive while A runs; D/E arrive exactly at its completion.
    // B precedes C by input order, despite appearing before A in this unsorted input.
    let input = workload(&[
        ("B", 3, 2),
        ("D", 7, 1),
        ("A", 2, 5),
        ("C", 3, 1),
        ("E", 7, 1),
        ("F", 20, 1),
    ]);
    let original = input.clone();
    let run = execute(&input);
    assert_eq!(
        serde_json::to_value(&run).unwrap(),
        json!({
            "events": [
                {"type":"arrival", "processId":"A", "time":2},
                {"type":"dispatch", "processId":"A", "time":2},
                {"type":"arrival", "processId":"B", "time":3},
                {"type":"arrival", "processId":"C", "time":3},
                {"type":"completion", "processId":"A", "time":7},
                {"type":"arrival", "processId":"D", "time":7},
                {"type":"arrival", "processId":"E", "time":7},
                {"type":"dispatch", "processId":"B", "time":7},
                {"type":"completion", "processId":"B", "time":9},
                {"type":"dispatch", "processId":"C", "time":9},
                {"type":"completion", "processId":"C", "time":10},
                {"type":"dispatch", "processId":"D", "time":10},
                {"type":"completion", "processId":"D", "time":11},
                {"type":"dispatch", "processId":"E", "time":11},
                {"type":"completion", "processId":"E", "time":12},
                {"type":"arrival", "processId":"F", "time":20},
                {"type":"dispatch", "processId":"F", "time":20},
                {"type":"completion", "processId":"F", "time":21}
            ],
            "intervals": [
                {"type":"idle", "start":0, "end":2},
                {"type":"execution", "processId":"A", "start":2, "end":7},
                {"type":"execution", "processId":"B", "start":7, "end":9},
                {"type":"execution", "processId":"C", "start":9, "end":10},
                {"type":"execution", "processId":"D", "start":10, "end":11},
                {"type":"execution", "processId":"E", "start":11, "end":12},
                {"type":"idle", "start":12, "end":20},
                {"type":"execution", "processId":"F", "start":20, "end":21}
            ],
            "finalTime":21,
            "aggregates":{
                "completedProcesses":6,"totalDuration":21,"busyTime":11,"idleTime":10,
                "cpuUtilization":11.0/21.0,"throughput":6.0/21.0,
                "waiting":{"mean":17.0/6.0,"p50":3,"p95":6},
                "turnaround":{"mean":28.0/6.0,"p50":5,"p95":7},
                "response":{"mean":17.0/6.0,"p50":3,"p95":6}
            },
            "metrics":[
                {"processId":"B", "completionTime":9, "turnaroundTime":6, "waitingTime":4, "responseTime":4},
                {"processId":"D", "completionTime":11, "turnaroundTime":4, "waitingTime":3, "responseTime":3},
                {"processId":"A", "completionTime":7, "turnaroundTime":5, "waitingTime":0, "responseTime":0},
                {"processId":"C", "completionTime":10, "turnaroundTime":7, "waitingTime":6, "responseTime":6},
                {"processId":"E", "completionTime":12, "turnaroundTime":5, "waitingTime":4, "responseTime":4},
                {"processId":"F", "completionTime":21, "turnaroundTime":1, "waitingTime":0, "responseTime":0}
            ]
        })
    );
    for _ in 0..10 {
        assert_eq!(execute(&input), run);
    }
    assert_eq!(input, original);
    round_trip(&run);
    for event in &run.events {
        round_trip(event);
    }
    for interval in &run.intervals {
        round_trip(interval);
    }
}

#[test]
fn simultaneous_initial_arrivals_all_precede_dispatch_in_input_order() {
    let run = execute(&workload(&[("Z", 0, 2), ("A", 0, 1)]));
    assert_eq!(
        &run.events[..3],
        &[
            CpuEvent::Arrival {
                process_id: "Z".into(),
                time: 0
            },
            CpuEvent::Arrival {
                process_id: "A".into(),
                time: 0
            },
            CpuEvent::Dispatch {
                process_id: "Z".into(),
                time: 0
            },
        ]
    );
    assert_eq!(
        run.intervals,
        vec![
            CpuInterval::Execution {
                process_id: "Z".into(),
                start: 0,
                end: 2
            },
            CpuInterval::Execution {
                process_id: "A".into(),
                start: 2,
                end: 3
            },
        ]
    );
}

#[test]
fn validation_precedes_support_checks_and_errors_round_trip() {
    let mut input = workload(&[("", 0, 0), ("", MAX_SAFE_INTEGER + 1, 1)]);
    input.algorithm = Algorithm::RoundRobin { time_quantum: 0 };
    input.context_switch_overhead = 1;
    let expected = ExecutionError::InvalidInput {
        errors: input.validate().unwrap_err(),
    };
    assert_eq!(execute_fcfs(&input), Err(expected.clone()));
    assert_eq!(
        serde_json::to_value(&expected).unwrap()["type"],
        "invalidInput"
    );
    round_trip(&expected);

    for algorithm in [
        Algorithm::Sjf {},
        Algorithm::Srtf {},
        Algorithm::RoundRobin { time_quantum: 1 },
        Algorithm::Mlfq {
            time_quantums: vec![1],
            priority_boost_interval: None,
        },
    ] {
        for processes in [vec![], vec![("P", 0, 1)]] {
            let mut input = workload(&processes);
            input.algorithm = algorithm.clone();
            assert_eq!(input.validate(), Ok(()));
            let expected = ExecutionError::UnsupportedAlgorithm {
                algorithm: algorithm.clone(),
            };
            assert_eq!(execute_fcfs(&input), Err(expected.clone()));
            assert_eq!(
                serde_json::to_value(&expected).unwrap(),
                json!({"type":"unsupportedAlgorithm", "algorithm":algorithm})
            );
            round_trip(&expected);
        }
    }
    for overhead in [1, MAX_SAFE_INTEGER] {
        let mut input = workload(&[]);
        input.context_switch_overhead = overhead;
        assert_eq!(input.validate(), Ok(()));
        let expected = ExecutionError::UnsupportedContextSwitchOverhead {
            context_switch_overhead: overhead,
        };
        assert_eq!(execute_fcfs(&input), Err(expected.clone()));
        assert_eq!(
            serde_json::to_value(&expected).unwrap(),
            json!({"type":"unsupportedContextSwitchOverhead", "contextSwitchOverhead":overhead})
        );
        round_trip(&expected);
    }
}

#[test]
fn safe_integer_boundaries_and_huge_gaps_use_only_discrete_events() {
    for processes in [
        vec![("P", 0, MAX_SAFE_INTEGER)],
        vec![("P", MAX_SAFE_INTEGER - 1, 1)],
        vec![("A", 1, 1), ("B", MAX_SAFE_INTEGER - 1, 1)],
        vec![("A", 0, MAX_SAFE_INTEGER - 1), ("B", 0, 1)],
    ] {
        let run = execute(&workload(&processes));
        assert_eq!(run.final_time, MAX_SAFE_INTEGER);
        assert_eq!(run.events.len(), processes.len() * 3);
        assert!(run.intervals.len() <= processes.len() * 2);
        round_trip(&run);
    }
    for processes in [
        vec![("P", MAX_SAFE_INTEGER, 1)],
        vec![("P", MAX_SAFE_INTEGER - 1, 2)],
        vec![("A", 1, MAX_SAFE_INTEGER - 1), ("B", 2, 1)],
    ] {
        let input = workload(&processes);
        assert_eq!(input.validate(), Ok(()));
        let error = execute_fcfs(&input).unwrap_err();
        let &(id, arrival, burst) = processes.last().unwrap();
        let start = if processes.len() == 1 {
            arrival
        } else {
            MAX_SAFE_INTEGER
        };
        assert_eq!(
            error,
            ExecutionError::TimestampOverflow {
                process_id: id.into(),
                start,
                cpu_burst: burst
            }
        );
        assert_eq!(
            serde_json::to_value(&error).unwrap(),
            json!({"type":"timestampOverflow", "processId":id, "start":start, "cpuBurst":burst})
        );
        round_trip(&error);
    }
}

#[test]
fn known_completion_and_latency_metrics() {
    // Also verify that metrics follow input order when arrival order differs.
    for processes in [
        vec![("P1", 0, 5), ("P2", 1, 2), ("P3", 2, 1)],
        vec![("P3", 2, 1), ("P1", 0, 5), ("P2", 1, 2)],
    ] {
        let run = execute(&workload(&processes));
        let expected = [
            ProcessMetrics {
                process_id: "P1".into(),
                completion_time: 5,
                turnaround_time: 5,
                waiting_time: 0,
                response_time: 0,
            },
            ProcessMetrics {
                process_id: "P2".into(),
                completion_time: 7,
                turnaround_time: 6,
                waiting_time: 4,
                response_time: 4,
            },
            ProcessMetrics {
                process_id: "P3".into(),
                completion_time: 8,
                turnaround_time: 6,
                waiting_time: 5,
                response_time: 5,
            },
        ];
        for (metrics, &(id, _, _)) in run.metrics.iter().zip(&processes) {
            assert_eq!(
                metrics,
                expected
                    .iter()
                    .find(|metrics| metrics.process_id == id)
                    .unwrap()
            );
        }
        round_trip(&run);
    }
}

#[test]
fn initial_idle_time_is_excluded_from_process_latency() {
    let run = execute(&workload(&[("late", 10, 3)]));
    assert_eq!(
        run.metrics,
        vec![ProcessMetrics {
            process_id: "late".into(),
            completion_time: 13,
            turnaround_time: 3,
            waiting_time: 0,
            response_time: 0,
        }]
    );
    assert_eq!(
        run.intervals,
        vec![
            CpuInterval::Idle { start: 0, end: 10 },
            CpuInterval::Execution {
                process_id: "late".into(),
                start: 10,
                end: 13
            },
        ]
    );
    round_trip(&run);
}
