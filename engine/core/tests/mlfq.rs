use kernellab_core::scheduling::{
    Algorithm, CpuEvent, CpuExecutionOptions, CpuExecutionResult, CpuInterval, CpuOutputMode,
    CpuWorkload, ExecutionError, MAX_SAFE_INTEGER, ProcessInput, ProcessMetrics, execute_cpu,
};
use serde_json::json;

fn workload(quantums: &[u64], overhead: u64, processes: &[(&str, u64, u64)]) -> CpuWorkload {
    CpuWorkload {
        processes: processes
            .iter()
            .map(|&(id, arrival_time, cpu_burst)| ProcessInput {
                id: id.into(),
                arrival_time,
                cpu_burst,
            })
            .collect(),
        algorithm: Algorithm::Mlfq {
            time_quantums: quantums.to_vec(),
            priority_boost_interval: None,
        },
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
    assert!(
        !history
            .events
            .iter()
            .any(|event| matches!(event, CpuEvent::Preemption { .. }))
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
    let mut clock = 0;
    for interval in &history.intervals {
        let (CpuInterval::Execution { start, end, .. }
        | CpuInterval::Idle { start, end }
        | CpuInterval::ContextSwitch { start, end }) = interval;
        assert_eq!(*start, clock);
        assert!(start < end);
        clock = *end;
    }
    assert_eq!(clock, trace.final_time);
    let aggregates = &trace.aggregates;
    assert_eq!(
        aggregates
            .busy_time
            .checked_add(aggregates.idle_time)
            .and_then(|time| time.checked_add(aggregates.context_switch_time)),
        Some(trace.final_time)
    );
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

fn slices(run: &CpuExecutionResult) -> Vec<(&str, u64, u64, u64)> {
    let history = run.trace.as_ref().unwrap();
    let levels: Vec<_> = history
        .events
        .iter()
        .filter_map(|event| match event {
            CpuEvent::QueueDispatch {
                process_id,
                time,
                queue_level,
                remaining_budget,
            } => Some((process_id.as_str(), *time, *queue_level, *remaining_budget)),
            _ => None,
        })
        .collect();
    let intervals: Vec<_> = history
        .intervals
        .iter()
        .filter_map(|interval| match interval {
            CpuInterval::Execution {
                process_id,
                start,
                end,
            } => Some((process_id.as_str(), *start, *end)),
            _ => None,
        })
        .collect();
    assert_eq!(levels.len(), intervals.len());
    intervals
        .into_iter()
        .zip(levels)
        .map(|((id, start, end), (dispatched, time, level, budget))| {
            assert_eq!((id, start), (dispatched, time));
            assert!(budget > 0);
            assert!(end - start <= budget);
            (id, level, start, end)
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

#[test]
fn known_case_preserves_unused_budget_and_first_dispatch() {
    let run = execute(&workload(&[2, 4], 0, &[("P1", 0, 7), ("P2", 3, 1)]));
    assert_eq!(
        slices(&run),
        vec![
            ("P1", 0, 0, 2),
            ("P1", 1, 2, 3),
            ("P2", 0, 3, 4),
            ("P1", 1, 4, 7),
            ("P1", 1, 7, 8)
        ]
    );
    assert_eq!(
        serde_json::to_value(&run.trace.as_ref().unwrap().events).unwrap(),
        json!([
            {"type":"arrival","processId":"P1","time":0},
            {"type":"dispatch","processId":"P1","time":0},
            {"type":"queueDispatch","processId":"P1","time":0,"queueLevel":0,"remainingBudget":2},
            {"type":"quantumExpiration","processId":"P1","time":2,"remainingTime":5},
            {"type":"queueLevelChange","processId":"P1","time":2,"fromQueue":0,"toQueue":1,"remainingBudget":4},
            {"type":"dispatch","processId":"P1","time":2},
            {"type":"queueDispatch","processId":"P1","time":2,"queueLevel":1,"remainingBudget":4},
            {"type":"arrival","processId":"P2","time":3},
            {"type":"priorityPreemption","processId":"P1","time":3,"remainingTime":4,"queueLevel":1,"remainingBudget":3},
            {"type":"dispatch","processId":"P2","time":3},
            {"type":"queueDispatch","processId":"P2","time":3,"queueLevel":0,"remainingBudget":2},
            {"type":"completion","processId":"P2","time":4},
            {"type":"dispatch","processId":"P1","time":4},
            {"type":"queueDispatch","processId":"P1","time":4,"queueLevel":1,"remainingBudget":3},
            {"type":"quantumExpiration","processId":"P1","time":7,"remainingTime":1},
            {"type":"dispatch","processId":"P1","time":7},
            {"type":"queueDispatch","processId":"P1","time":7,"queueLevel":1,"remainingBudget":4},
            {"type":"completion","processId":"P1","time":8}
        ])
    );
    assert_eq!(
        run.metrics,
        vec![
            ProcessMetrics {
                process_id: "P1".into(),
                completion_time: 8,
                turnaround_time: 8,
                waiting_time: 1,
                response_time: 0
            },
            ProcessMetrics {
                process_id: "P2".into(),
                completion_time: 4,
                turnaround_time: 1,
                waiting_time: 0,
                response_time: 0
            },
        ]
    );
    assert_eq!(
        (
            run.final_time,
            run.aggregates.busy_time,
            run.aggregates.context_switch_count
        ),
        (8, 8, 2)
    );
}

#[test]
fn empty_lone_demotion_and_idle_gaps() {
    let empty = execute(&workload(&[1, 2, 3], 5, &[]));
    assert_eq!(empty.final_time, 0);
    assert!(empty.metrics.is_empty());
    assert!(slices(&empty).is_empty());
    let lone = execute(&workload(&[1, 2, 3], MAX_SAFE_INTEGER, &[(" P α ", 0, 10)]));
    assert_eq!(
        slices(&lone),
        vec![
            (" P α ", 0, 0, 1),
            (" P α ", 1, 1, 3),
            (" P α ", 2, 3, 6),
            (" P α ", 2, 6, 9),
            (" P α ", 2, 9, 10)
        ]
    );
    let changes: Vec<_> = lone
        .trace
        .as_ref()
        .unwrap()
        .events
        .iter()
        .filter_map(|event| match event {
            CpuEvent::QueueLevelChange {
                time,
                from_queue,
                to_queue,
                remaining_budget,
                ..
            } => Some((*time, *from_queue, *to_queue, *remaining_budget)),
            _ => None,
        })
        .collect();
    assert_eq!(changes, vec![(1, 0, 1, 2), (3, 1, 2, 3)]);
    assert_eq!(lone.aggregates.context_switch_count, 0);
    let idle = execute(&workload(&[2, 4], 3, &[("B", 10, 1), ("A", 3, 3)]));
    assert_eq!(
        slices(&idle),
        vec![("A", 0, 3, 5), ("A", 1, 5, 6), ("B", 0, 10, 11)]
    );
    assert_eq!(
        (
            idle.aggregates.idle_time,
            idle.aggregates.context_switch_count
        ),
        (7, 0)
    );
}

#[test]
fn lowest_queue_rotates_fifo_and_simultaneous_arrivals_use_input_order() {
    let run = execute(&workload(&[1, 2], 0, &[("Z", 0, 4), ("A", 0, 4)]));
    assert_eq!(
        slices(&run),
        vec![
            ("Z", 0, 0, 1),
            ("A", 0, 1, 2),
            ("Z", 1, 2, 4),
            ("A", 1, 4, 6),
            ("Z", 1, 6, 7),
            ("A", 1, 7, 8)
        ]
    );
    assert_eq!(
        run.trace
            .as_ref()
            .unwrap()
            .events
            .iter()
            .filter(|event| matches!(event, CpuEvent::QueueLevelChange { .. }))
            .count(),
        2
    );
}

#[test]
fn higher_priority_preemption_restores_front_position_and_preserves_budget() {
    let run = execute(&workload(
        &[1, 4],
        0,
        &[("A", 0, 8), ("B", 0, 8), ("C", 3, 1), ("D", 3, 1)],
    ));
    assert_eq!(
        slices(&run),
        vec![
            ("A", 0, 0, 1),
            ("B", 0, 1, 2),
            ("A", 1, 2, 3),
            ("C", 0, 3, 4),
            ("D", 0, 4, 5),
            ("A", 1, 5, 8),
            ("B", 1, 8, 12),
            ("A", 1, 12, 15),
            ("B", 1, 15, 18)
        ]
    );
    assert_eq!(
        events_at(&run, 3),
        vec![
            json!({"type":"arrival","processId":"C","time":3}),
            json!({"type":"arrival","processId":"D","time":3}),
            json!({"type":"priorityPreemption","processId":"A","time":3,"remainingTime":6,"queueLevel":1,"remainingBudget":3}),
            json!({"type":"dispatch","processId":"C","time":3}),
            json!({"type":"queueDispatch","processId":"C","time":3,"queueLevel":0,"remainingBudget":1}),
        ]
    );
    assert!(events_at(&run, 5).contains(
        &json!({"type":"queueDispatch","processId":"A","time":5,"queueLevel":1,"remainingBudget":3})
    ));
}

#[test]
fn same_priority_arrivals_do_not_interrupt_and_budget_boundaries_admit_first() {
    let run = execute(&workload(&[4, 6], 0, &[("A", 0, 5), ("B", 1, 1)]));
    assert_eq!(
        slices(&run),
        vec![("A", 0, 0, 4), ("B", 0, 4, 5), ("A", 1, 5, 6)]
    );
    assert!(
        !run.trace
            .as_ref()
            .unwrap()
            .events
            .iter()
            .any(|event| matches!(event, CpuEvent::PriorityPreemption { .. }))
    );
    let boundary = execute(&workload(&[2, 4], 0, &[("A", 0, 5), ("B", 2, 1)]));
    assert_eq!(
        events_at(&boundary, 2),
        vec![
            json!({"type":"arrival","processId":"B","time":2}),
            json!({"type":"quantumExpiration","processId":"A","time":2,"remainingTime":3}),
            json!({"type":"queueLevelChange","processId":"A","time":2,"fromQueue":0,"toQueue":1,"remainingBudget":4}),
            json!({"type":"dispatch","processId":"B","time":2}),
            json!({"type":"queueDispatch","processId":"B","time":2,"queueLevel":0,"remainingBudget":2}),
        ]
    );
    let completion = execute(&workload(&[2, 4], 0, &[("A", 0, 2), ("B", 2, 1)]));
    assert_eq!(
        events_at(&completion, 2),
        vec![
            json!({"type":"completion","processId":"A","time":2}),
            json!({"type":"arrival","processId":"B","time":2}),
            json!({"type":"dispatch","processId":"B","time":2}),
            json!({"type":"queueDispatch","processId":"B","time":2,"queueLevel":0,"remainingBudget":2}),
        ]
    );
}

#[test]
fn one_queue_matches_round_robin_schedules_metrics_and_existing_events() {
    for quantum in [1, 2, MAX_SAFE_INTEGER] {
        for overhead in [0, 1] {
            for processes in [
                vec![],
                vec![("P1", 0, 5), ("P2", 1, 3), ("P3", 2, 1)],
                vec![("B", 10, 2), ("A", 2, 4)],
            ] {
                let input = workload(&[quantum], overhead, &processes);
                let mlfq = execute(&input);
                let mut rr_input = input.clone();
                rr_input.algorithm = Algorithm::RoundRobin {
                    time_quantum: quantum,
                };
                let rr = execute_cpu(&rr_input, options(CpuOutputMode::Trace)).unwrap();
                assert_eq!(mlfq.final_time, rr.final_time);
                assert_eq!(mlfq.metrics, rr.metrics);
                assert_eq!(mlfq.aggregates, rr.aggregates);
                let history = mlfq.trace.unwrap();
                let rr_history = rr.trace.unwrap();
                assert_eq!(history.intervals, rr_history.intervals);
                let events: Vec<_> = history
                    .events
                    .into_iter()
                    .filter(|event| !matches!(event, CpuEvent::QueueDispatch { .. }))
                    .collect();
                assert_eq!(events, rr_history.events);
            }
        }
    }
}

#[test]
fn switching_preserves_unused_budget_and_reconsiders_highest_priority_arrivals() {
    let run = execute(&workload(
        &[1, 4],
        2,
        &[("A", 0, 5), ("C", 2, 1), ("D", 3, 1)],
    ));
    assert_eq!(
        slices(&run),
        vec![
            ("A", 0, 0, 1),
            ("A", 1, 1, 2),
            ("C", 0, 4, 5),
            ("D", 0, 7, 8),
            ("A", 1, 10, 13)
        ]
    );
    assert!(events_at(&run, 10).contains(&json!({"type":"queueDispatch","processId":"A","time":10,"queueLevel":1,"remainingBudget":3})));
    assert_eq!(
        (
            run.aggregates.context_switch_count,
            run.aggregates.context_switch_time
        ),
        (3, 6)
    );
    let reconsider = execute(&workload(
        &[1, 4],
        2,
        &[("A", 0, 3), ("B", 0, 3), ("C", 5, 1)],
    ));
    assert_eq!(
        slices(&reconsider),
        vec![
            ("A", 0, 0, 1),
            ("B", 0, 3, 4),
            ("C", 0, 6, 7),
            ("A", 1, 9, 11),
            ("B", 1, 13, 15)
        ]
    );
    assert_eq!(
        (
            reconsider.aggregates.context_switch_count,
            reconsider.aggregates.context_switch_time
        ),
        (4, 8)
    );
    assert_eq!(
        events_at(&reconsider, 5),
        vec![json!({"type":"arrival","processId":"C","time":5})]
    );
    assert_eq!(
        events_at(&reconsider, 6),
        vec![
            json!({"type":"contextSwitchEnd","time":6}),
            json!({"type":"dispatch","processId":"C","time":6}),
            json!({"type":"queueDispatch","processId":"C","time":6,"queueLevel":0,"remainingBudget":1})
        ]
    );
}

#[test]
fn boosts_are_validated_but_rejected_and_invalid_quantums_still_fail_validation() {
    for interval in [1, MAX_SAFE_INTEGER] {
        let mut input = workload(&[1, 2], 0, &[]);
        input.algorithm = Algorithm::Mlfq {
            time_quantums: vec![1, 2],
            priority_boost_interval: Some(interval),
        };
        assert_eq!(input.validate(), Ok(()));
        let expected = ExecutionError::UnsupportedPriorityBoost {
            priority_boost_interval: interval,
        };
        for mode in [CpuOutputMode::Trace, CpuOutputMode::Summary] {
            assert_eq!(execute_cpu(&input, options(mode)), Err(expected.clone()));
        }
        assert_eq!(
            serde_json::from_str::<ExecutionError>(&serde_json::to_string(&expected).unwrap())
                .unwrap(),
            expected
        );
    }
    for algorithm in [
        Algorithm::Mlfq {
            time_quantums: vec![],
            priority_boost_interval: None,
        },
        Algorithm::Mlfq {
            time_quantums: vec![0],
            priority_boost_interval: None,
        },
        Algorithm::Mlfq {
            time_quantums: vec![MAX_SAFE_INTEGER + 1],
            priority_boost_interval: None,
        },
        Algorithm::Mlfq {
            time_quantums: vec![1],
            priority_boost_interval: Some(0),
        },
    ] {
        let mut input = workload(&[1], 0, &[]);
        input.algorithm = algorithm;
        let expected = ExecutionError::InvalidInput {
            errors: input.validate().unwrap_err(),
        };
        for mode in [CpuOutputMode::Trace, CpuOutputMode::Summary] {
            assert_eq!(execute_cpu(&input, options(mode)), Err(expected.clone()));
        }
    }
}

#[test]
fn large_time_gaps_bounded_budgets_and_overflow_use_checked_timestamps() {
    let run = execute(&workload(
        &[1, MAX_SAFE_INTEGER],
        0,
        &[("P", MAX_SAFE_INTEGER - 3, 3)],
    ));
    assert_eq!(run.final_time, MAX_SAFE_INTEGER);
    assert_eq!(
        slices(&run),
        vec![
            ("P", 0, MAX_SAFE_INTEGER - 3, MAX_SAFE_INTEGER - 2),
            ("P", 1, MAX_SAFE_INTEGER - 2, MAX_SAFE_INTEGER)
        ]
    );
    for input in [
        workload(&[1, 2], 0, &[("P", MAX_SAFE_INTEGER, 1)]),
        workload(
            &[1, 2],
            2,
            &[
                ("A", MAX_SAFE_INTEGER - 2, 1),
                ("B", MAX_SAFE_INTEGER - 2, 1),
            ],
        ),
    ] {
        assert_eq!(input.validate(), Ok(()));
        let error = execute_cpu(&input, options(CpuOutputMode::Trace)).unwrap_err();
        assert!(matches!(
            error,
            ExecutionError::TimestampOverflow { .. } | ExecutionError::ContextSwitchOverflow { .. }
        ));
        assert_eq!(
            execute_cpu(&input, options(CpuOutputMode::Summary)),
            Err(error)
        );
    }
}
