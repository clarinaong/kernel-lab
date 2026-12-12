use kernellab_core::scheduling::*;

fn workload(algorithm: Algorithm, processes: &[(&str, u64, u64)]) -> CpuWorkload {
    CpuWorkload {
        algorithm,
        context_switch_overhead: 0,
        processes: processes
            .iter()
            .map(|&(id, arrival_time, cpu_burst)| ProcessInput {
                id: id.into(),
                arrival_time,
                cpu_burst,
            })
            .collect(),
    }
}
fn trace(input: &CpuWorkload) -> CpuTrace {
    execute_cpu(
        input,
        CpuExecutionOptions {
            output_mode: CpuOutputMode::Trace,
        },
    )
    .unwrap()
    .trace
    .unwrap()
}
fn states(trace: &CpuTrace) -> Vec<CpuState> {
    let history = trace.inspection.as_ref().unwrap();
    assert_eq!(history.changes.len(), trace.events.len());
    let mut state = history.initial.clone();
    let mut result = vec![state.clone()];
    for change in &history.changes {
        state.cpu = change.cpu.clone();
        for process in &change.processes {
            state.processes[process.process_index] = process.clone();
        }
        for queue in &change.ready_queue_changes {
            state.ready_queues[queue.queue_level].splice(
                queue.start..queue.start + queue.delete_count,
                queue.insert.clone(),
            );
        }
        result.push(state.clone());
    }
    result
}

#[test]
fn initial_and_same_time_arrivals_preserve_engine_queue_order_for_each_policy() {
    for (algorithm, order) in [
        (Algorithm::Fcfs {}, vec![0, 1, 2]),
        (Algorithm::Sjf {}, vec![2, 1, 0]),
        (Algorithm::Srtf {}, vec![2, 1, 0]),
        (Algorithm::RoundRobin { time_quantum: 2 }, vec![0, 1, 2]),
    ] {
        let trace = trace(&workload(
            algorithm,
            &[("A", 0, 5), ("B", 0, 2), ("C", 0, 1)],
        ));
        let states = states(&trace);
        assert_eq!(states[0].cpu, CpuStatus::Idle);
        assert!(
            states[0]
                .processes
                .iter()
                .all(|p| p.state == CpuProcessStatus::NotArrived)
        );
        assert_eq!(states[1].ready_queues, vec![vec![0]]);
        assert_eq!(states[3].ready_queues, vec![order.clone()]);
        assert_eq!(
            states[4].cpu,
            CpuStatus::Running {
                process_index: order[0]
            }
        );
        assert_eq!(states[4].ready_queues, vec![order[1..].to_vec()]);
        assert!(
            states
                .last()
                .unwrap()
                .processes
                .iter()
                .all(|p| p.state == CpuProcessStatus::Completed && p.remaining_time == 0)
        );
    }
}

#[test]
fn srtf_remaining_duration_and_preemption_are_authoritative_at_each_boundary() {
    let trace = trace(&workload(
        Algorithm::Srtf {},
        &[("P1", 0, 8), ("P2", 1, 4), ("P3", 2, 2)],
    ));
    let states = states(&trace);
    let arrival = trace
        .events
        .iter()
        .position(|e| matches!(e, CpuEvent::Arrival { process_id, .. } if process_id == "P2"))
        .unwrap();
    assert_eq!(
        states[arrival + 1].cpu,
        CpuStatus::Running { process_index: 0 }
    );
    assert_eq!(states[arrival + 1].processes[0].remaining_time, 7);
    assert_eq!(states[arrival + 1].ready_queues, vec![vec![1]]);
    assert_eq!(states[arrival + 2].cpu, CpuStatus::Idle);
    assert_eq!(states[arrival + 2].ready_queues, vec![vec![1, 0]]);
    assert_eq!(
        states[arrival + 2].processes[0].state,
        CpuProcessStatus::Ready
    );
}

#[test]
fn round_robin_arrivals_precede_requeue_even_at_equal_timestamps() {
    let trace = trace(&workload(
        Algorithm::RoundRobin { time_quantum: 2 },
        &[("P1", 0, 5), ("P2", 1, 3), ("P3", 2, 1)],
    ));
    let states = states(&trace);
    let expiration = trace
        .events
        .iter()
        .position(|e| matches!(e, CpuEvent::QuantumExpiration { .. }))
        .unwrap();
    assert_eq!(states[expiration].ready_queues, vec![vec![1, 2]]);
    assert_eq!(states[expiration + 1].ready_queues, vec![vec![1, 2, 0]]);
    assert_eq!(states[expiration + 1].processes[0].remaining_time, 3);
}

#[test]
fn mlfq_demotion_and_higher_priority_preemption_preserve_unused_budget() {
    let trace = trace(&workload(
        Algorithm::Mlfq {
            time_quantums: vec![2, 4],
            priority_boost_interval: None,
        },
        &[("P1", 0, 7), ("P2", 3, 1)],
    ));
    let states = states(&trace);
    let demotion = trace
        .events
        .iter()
        .position(|e| matches!(e, CpuEvent::QueueLevelChange { .. }))
        .unwrap();
    assert_eq!(states[demotion + 1].ready_queues, vec![vec![], vec![0]]);
    assert_eq!(states[demotion + 1].processes[0].queue_level, Some(1));
    assert_eq!(states[demotion + 1].processes[0].remaining_budget, Some(4));
    let preempt = trace
        .events
        .iter()
        .position(|e| matches!(e, CpuEvent::PriorityPreemption { .. }))
        .unwrap();
    assert_eq!(states[preempt + 1].ready_queues, vec![vec![1], vec![0]]);
    assert_eq!(states[preempt + 1].processes[0].remaining_time, 4);
    assert_eq!(states[preempt + 1].processes[0].remaining_budget, Some(3));
    let resumed = trace.events.iter().position(|e| matches!(e, CpuEvent::QueueDispatch { process_id, time:4, .. } if process_id == "P1")).unwrap();
    assert_eq!(states[resumed + 1].processes[0].remaining_budget, Some(3));
}

#[test]
fn mlfq_boost_queue_order_and_budgets_match_recorded_engine_boosts() {
    let trace = trace(&workload(
        Algorithm::Mlfq {
            time_quantums: vec![2, 4],
            priority_boost_interval: Some(6),
        },
        &[("P1", 0, 8), ("P2", 0, 8)],
    ));
    let states = states(&trace);
    let boost = trace
        .events
        .iter()
        .position(|e| matches!(e, CpuEvent::PriorityBoost { time: 6, .. }))
        .unwrap();
    let state = &states[boost + 1];
    assert_eq!(state.cpu, CpuStatus::Idle);
    assert_eq!(state.ready_queues, vec![vec![1, 0], vec![]]);
    assert_eq!(
        state
            .processes
            .iter()
            .map(|p| p.remaining_time)
            .collect::<Vec<_>>(),
        vec![4, 6]
    );
    assert!(
        state
            .processes
            .iter()
            .all(|p| p.state == CpuProcessStatus::Ready
                && p.queue_level == Some(0)
                && p.remaining_budget == Some(2))
    );
    assert_eq!(states[boost + 2], *state); // preemption metadata does not duplicate a requeue
}

#[test]
fn context_switch_arrivals_preserve_ready_queue_without_a_running_process() {
    let mut input = workload(Algorithm::Fcfs {}, &[("A", 0, 1), ("B", 0, 2), ("C", 2, 1)]);
    input.context_switch_overhead = 3;
    let trace = trace(&input);
    let states = states(&trace);
    let arrival = trace
        .events
        .iter()
        .position(|e| matches!(e, CpuEvent::Arrival { process_id, .. } if process_id == "C"))
        .unwrap();
    assert_eq!(states[arrival + 1].cpu, CpuStatus::ContextSwitch);
    assert_eq!(states[arrival + 1].ready_queues, vec![vec![1, 2]]);
    assert_eq!(states[arrival + 1].processes[1].remaining_time, 2);
    assert!(
        !states[arrival + 1]
            .processes
            .iter()
            .any(|p| p.state == CpuProcessStatus::Running)
    );
    let idle = execute_cpu(
        &workload(Algorithm::Fcfs {}, &[("P", 5, 1)]),
        CpuExecutionOptions {
            output_mode: CpuOutputMode::Trace,
        },
    )
    .unwrap()
    .trace
    .unwrap();
    assert_eq!(idle.inspection.unwrap().changes[0].cpu, CpuStatus::Idle);
}

#[test]
fn empty_and_summary_modes_and_added_inspection_record_accounting() {
    let empty = workload(Algorithm::Fcfs {}, &[]);
    assert!(
        trace(&empty)
            .inspection
            .unwrap()
            .initial
            .processes
            .is_empty()
    );
    assert!(
        execute_cpu(
            &empty,
            CpuExecutionOptions {
                output_mode: CpuOutputMode::Summary
            }
        )
        .unwrap()
        .trace
        .is_none()
    );
    let input = workload(Algorithm::Fcfs {}, &[("P", 0, 1)]);
    let limits = CpuExecutionLimits {
        scheduling_steps: 100,
        trace_records: 4,
    };
    assert_eq!(
        execute_cpu_with_limits(
            &input,
            CpuExecutionOptions {
                output_mode: CpuOutputMode::Trace
            },
            limits
        ),
        Err(ExecutionError::ExecutionLimitExceeded {})
    );
    assert!(
        execute_cpu_with_limits(
            &input,
            CpuExecutionOptions {
                output_mode: CpuOutputMode::Summary
            },
            limits
        )
        .is_ok()
    );
    // Three changes retain three process replacements, not three full process lists.
    let history = trace(&input).inspection.unwrap();
    assert_eq!(
        history
            .changes
            .iter()
            .map(|c| c.processes.len())
            .sum::<usize>(),
        3
    );
}
