use kernellab_core::scheduling::{
    AggregateMetrics, Algorithm, CpuInterval, CpuRun, CpuWorkload, LatencyMetrics,
    MAX_SAFE_INTEGER, ProcessInput, execute_fcfs,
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

fn latency(mean: f64, p50: u64, p95: u64) -> LatencyMetrics {
    LatencyMetrics {
        mean: Some(mean),
        p50: Some(p50),
        p95: Some(p95),
    }
}

fn execute(input: &CpuWorkload) -> CpuRun {
    let run = execute_fcfs(input).unwrap();
    let aggregate = &run.aggregates;
    assert_eq!(aggregate.completed_processes, run.metrics.len() as u64);
    assert_eq!(aggregate.completed_processes, input.processes.len() as u64);
    assert_eq!(aggregate.total_duration, run.final_time);
    assert_eq!(
        aggregate.busy_time.checked_add(aggregate.idle_time),
        Some(run.final_time)
    );
    assert!((0.0..=1.0).contains(&aggregate.cpu_utilization));
    assert!(aggregate.throughput.is_finite());
    let (mut busy, mut idle) = (0, 0);
    for interval in &run.intervals {
        match interval {
            CpuInterval::Execution { start, end, .. } => busy += end - start,
            CpuInterval::Idle { start, end } => idle += end - start,
            CpuInterval::ContextSwitch { .. } => {
                panic!("Zero-overhead runs must not collect switching intervals.")
            }
        }
    }
    assert_eq!((aggregate.busy_time, aggregate.idle_time), (busy, idle));
    for distribution in [
        &aggregate.waiting,
        &aggregate.turnaround,
        &aggregate.response,
    ] {
        if input.processes.is_empty() {
            assert_eq!(distribution, &LatencyMetrics::default());
        } else {
            assert!(distribution.mean.unwrap().is_finite());
            assert!(distribution.p50.unwrap() <= distribution.p95.unwrap());
            assert!(distribution.p95.unwrap() <= MAX_SAFE_INTEGER);
        }
    }
    let encoded = serde_json::to_string(&run).unwrap();
    let decoded: CpuRun = serde_json::from_str(&encoded).unwrap();
    assert_eq!(decoded.aggregates, run.aggregates);
    assert_eq!(decoded.events, run.events);
    assert_eq!(decoded.intervals, run.intervals);
    assert_eq!(decoded.metrics, run.metrics);
    assert_eq!(decoded.final_time, run.final_time);
    run
}

#[test]
fn empty_aggregates_have_zero_totals_and_null_distributions() {
    let run = execute(&workload(&[]));
    assert_eq!(run.aggregates, AggregateMetrics::default());
    assert_eq!(
        serde_json::to_value(&run.aggregates).unwrap(),
        json!({
            "completedProcesses":0,"totalDuration":0,"busyTime":0,"idleTime":0,"contextSwitchTime":0,"contextSwitchCount":0,
            "cpuUtilization":0.0,"throughput":0.0,
            "waiting":{"mean":null,"p50":null,"p95":null},
            "turnaround":{"mean":null,"p50":null,"p95":null},
            "response":{"mean":null,"p50":null,"p95":null}
        })
    );
}

#[test]
fn single_process_observation_includes_initial_idle_time() {
    for arrival in [0, 10] {
        let run = execute(&workload(&[("P", arrival, 5)]));
        let duration = arrival + 5;
        assert_eq!(
            run.aggregates,
            AggregateMetrics {
                completed_processes: 1,
                total_duration: duration,
                busy_time: 5,
                idle_time: arrival,
                context_switch_time: 0,
                context_switch_count: 0,
                cpu_utilization: 5.0 / duration as f64,
                throughput: 1.0 / duration as f64,
                waiting: latency(0.0, 0, 0),
                turnaround: latency(5.0, 5, 5),
                response: latency(0.0, 0, 0),
            }
        );
    }
}

#[test]
fn known_continuously_busy_workload_and_unsorted_input() {
    for processes in [
        vec![("P1", 0, 5), ("P2", 1, 2), ("P3", 2, 1)],
        vec![("P3", 2, 1), ("P1", 0, 5), ("P2", 1, 2)],
    ] {
        let run = execute(&workload(&processes));
        assert_eq!(
            run.aggregates,
            AggregateMetrics {
                completed_processes: 3,
                total_duration: 8,
                busy_time: 8,
                idle_time: 0,
                context_switch_time: 0,
                context_switch_count: 2,
                cpu_utilization: 1.0,
                throughput: 3.0 / 8.0,
                waiting: latency(3.0, 4, 5),
                turnaround: latency(17.0 / 3.0, 6, 6),
                response: latency(3.0, 4, 5),
            }
        );
    }
}

#[test]
fn idle_gaps_and_repeated_values() {
    let run = execute(&workload(&[("C", 20, 2), ("A", 2, 2), ("B", 10, 2)]));
    assert_eq!(
        run.aggregates,
        AggregateMetrics {
            completed_processes: 3,
            total_duration: 22,
            busy_time: 6,
            idle_time: 16,
            context_switch_time: 0,
            context_switch_count: 0,
            cpu_utilization: 6.0 / 22.0,
            throughput: 3.0 / 22.0,
            waiting: latency(0.0, 0, 0),
            turnaround: latency(2.0, 2, 2),
            response: latency(0.0, 0, 0),
        }
    );
}

#[test]
fn nearest_rank_handles_single_odd_even_and_larger_sample_counts() {
    for (count, p50, p95) in [
        (1, 0, 0),
        (2, 0, 1),
        (3, 1, 2),
        (4, 1, 3),
        (20, 9, 18),
        (21, 10, 19),
    ] {
        let mut input = workload(&[]);
        // Simultaneous arrivals create waiting samples 0..count in dispatch order.
        input.processes = (0..count)
            .map(|index| ProcessInput {
                id: index.to_string(),
                arrival_time: 0,
                cpu_burst: 1,
            })
            .collect();
        let run = execute(&input);
        let mean_waiting = (count - 1) as f64 / 2.0;
        assert_eq!(run.aggregates.waiting, latency(mean_waiting, p50, p95));
        assert_eq!(run.aggregates.response, run.aggregates.waiting);
        assert_eq!(
            run.aggregates.turnaround,
            latency(mean_waiting + 1.0, p50 + 1, p95 + 1)
        );
    }
}

#[test]
fn large_safe_times_keep_wide_sums_and_finite_means() {
    // Both latency sums exceed u64::MAX, while every serialized integer remains safe.
    let mut input = workload(&[("first", 0, MAX_SAFE_INTEGER - 4096)]);
    input.processes.extend((0..4096).map(|index| ProcessInput {
        id: format!("next{index}"),
        arrival_time: 0,
        cpu_burst: 1,
    }));
    let run = execute(&input);
    assert_eq!(run.final_time, MAX_SAFE_INTEGER);
    assert_eq!(run.aggregates.busy_time, MAX_SAFE_INTEGER);
    assert_eq!(run.aggregates.idle_time, 0);
    for (distribution, samples) in [
        (
            &run.aggregates.waiting,
            run.metrics
                .iter()
                .map(|m| m.waiting_time)
                .collect::<Vec<_>>(),
        ),
        (
            &run.aggregates.turnaround,
            run.metrics
                .iter()
                .map(|m| m.turnaround_time)
                .collect::<Vec<_>>(),
        ),
    ] {
        let sum: u128 = samples.iter().map(|&value| u128::from(value)).sum();
        assert!(sum > u128::from(u64::MAX));
        assert_eq!(distribution.mean, Some(sum as f64 / samples.len() as f64));
        assert!(distribution.mean.unwrap().is_finite());
    }
    assert_eq!(run.aggregates.waiting, run.aggregates.response);
    let late = execute(&workload(&[("late", MAX_SAFE_INTEGER - 1, 1)]));
    assert_eq!(late.aggregates.idle_time, MAX_SAFE_INTEGER - 1);
    assert_eq!(late.aggregates.turnaround, latency(1.0, 1, 1));
    assert_eq!(late.aggregates.waiting, latency(0.0, 0, 0));
}
