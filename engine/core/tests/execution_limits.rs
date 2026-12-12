use kernellab_core::scheduling::{
    Algorithm, CpuExecutionLimits, CpuExecutionOptions, CpuOutputMode, CpuWorkload, ExecutionError,
    ProcessInput, execute_cpu, execute_cpu_with_limits,
};

fn workload(algorithm: Algorithm) -> CpuWorkload {
    CpuWorkload {
        processes: vec![ProcessInput {
            id: "p".into(),
            arrival_time: 0,
            cpu_burst: 3,
        }],
        algorithm,
        context_switch_overhead: 0,
    }
}

#[test]
fn exact_step_and_record_budgets_preserve_results() {
    let input = workload(Algorithm::Fcfs {});
    for output_mode in [CpuOutputMode::Trace, CpuOutputMode::Summary] {
        let options = CpuExecutionOptions { output_mode };
        let limits = CpuExecutionLimits {
            scheduling_steps: 7,
            trace_records: 16,
        };
        assert_eq!(
            execute_cpu_with_limits(&input, options, limits),
            execute_cpu(&input, options)
        );
        assert_eq!(
            execute_cpu_with_limits(
                &input,
                options,
                CpuExecutionLimits {
                    scheduling_steps: 2,
                    ..limits
                }
            ),
            Err(ExecutionError::ExecutionLimitExceeded {})
        );
        let no_records = CpuExecutionLimits {
            trace_records: 0,
            ..limits
        };
        if output_mode == CpuOutputMode::Summary {
            assert!(execute_cpu_with_limits(&input, options, no_records).is_ok());
        } else {
            assert_eq!(
                execute_cpu_with_limits(
                    &input,
                    options,
                    CpuExecutionLimits {
                        trace_records: 15,
                        ..limits
                    }
                ),
                Err(ExecutionError::ExecutionLimitExceeded {})
            );
        }
    }
}

#[test]
fn summary_counts_boosts_during_running_and_context_switching() {
    for overhead in [0, 1000] {
        let mut input = workload(Algorithm::Mlfq {
            time_quantums: vec![1000],
            priority_boost_interval: Some(1),
        });
        input.processes[0].cpu_burst = 1000;
        if overhead > 0 {
            input.processes[0].cpu_burst = 1;
            input.processes.push(ProcessInput {
                id: "q".into(),
                arrival_time: 0,
                cpu_burst: 1,
            });
        }
        input.context_switch_overhead = overhead;
        for output_mode in [CpuOutputMode::Trace, CpuOutputMode::Summary] {
            assert_eq!(
                execute_cpu_with_limits(
                    &input,
                    CpuExecutionOptions { output_mode },
                    CpuExecutionLimits {
                        scheduling_steps: 30,
                        trace_records: 1000
                    }
                ),
                Err(ExecutionError::ExecutionLimitExceeded {})
            );
        }
    }
}
