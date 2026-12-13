use kernellab_core::session::{ExecutionPhase, ExecutionSession};
use kernellab_core::{memory as m, scheduling as c};

fn finish<T, E: std::fmt::Debug>(mut session: ExecutionSession<T, E>, chunk: u64) -> T {
    let mut previous = session.progress();
    loop {
        let terminal = session.advance(chunk);
        let progress = session.progress();
        assert!(progress.work_units - previous.work_units <= chunk);
        assert!(progress.completed >= previous.completed);
        assert!(progress.completed <= progress.total);
        previous = progress;
        if let Some(result) = terminal {
            assert!(session.is_finished());
            assert!(session.advance(chunk).is_none());
            return result.unwrap();
        }
    }
}
#[test]
fn cpu_all_policies_modes_and_chunk_sizes_are_exact() {
    for algorithm in [
        c::Algorithm::Fcfs {},
        c::Algorithm::Sjf {},
        c::Algorithm::Srtf {},
        c::Algorithm::RoundRobin { time_quantum: 2 },
        c::Algorithm::Mlfq {
            time_quantums: vec![2, 4, 8],
            priority_boost_interval: Some(5),
        },
    ] {
        for overhead in [0, 2] {
            let workload = c::CpuWorkload {
                algorithm: algorithm.clone(),
                context_switch_overhead: overhead,
                processes: [(0, 12), (0, 1), (1, 4), (5, 2), (20, 3)]
                    .iter()
                    .enumerate()
                    .map(|(i, &(arrival_time, cpu_burst))| c::ProcessInput {
                        id: format!("P{i}"),
                        arrival_time,
                        cpu_burst,
                    })
                    .collect(),
            };
            for output_mode in [c::CpuOutputMode::Trace, c::CpuOutputMode::Summary] {
                let options = c::CpuExecutionOptions { output_mode };
                let expected = c::execute_cpu(&workload, options).unwrap();
                for chunk in [1, 2, 7, 256] {
                    assert_eq!(
                        finish(c::cpu_session(workload.clone(), options, None, None), chunk),
                        expected
                    );
                }
            }
        }
    }
}
#[test]
fn memory_all_policies_scans_preprocessing_and_modes_are_exact() {
    for algorithm in [
        m::Algorithm::Fifo {},
        m::Algorithm::Lru {},
        m::Algorithm::Optimal {},
        m::Algorithm::Clock {},
    ] {
        let workload = m::MemoryWorkload {
            algorithm,
            frame_count: 3,
            references: vec![1, 2, 3, 1, 4, 2, 5, 6, 7, 8, 6, 7, 8, 9, 0],
        };
        for output_mode in [m::MemoryOutputMode::Trace, m::MemoryOutputMode::Summary] {
            let options = m::MemoryExecutionOptions { output_mode };
            let expected = m::execute_memory(&workload, options).unwrap();
            for chunk in [1, 2, 7, 256] {
                assert_eq!(
                    finish(
                        m::memory_session(workload.clone(), options, None, None),
                        chunk
                    ),
                    expected
                );
            }
        }
    }
}
#[test]
fn preprocessing_is_resumable_and_limits_are_cumulative() {
    let workload = m::MemoryWorkload {
        algorithm: m::Algorithm::Optimal {},
        frame_count: 3,
        references: (0..100).collect(),
    };
    let options = m::MemoryExecutionOptions {
        output_mode: m::MemoryOutputMode::Summary,
    };
    let mut session = m::memory_session(workload.clone(), options, None, None);
    assert!(session.advance(1).is_none());
    assert_eq!(session.progress().phase, ExecutionPhase::Preprocessing);
    assert_eq!(session.progress().preprocessed, 0);
    while session.progress().preprocessed == 0 {
        assert!(session.advance(1).is_none());
    }
    assert_eq!(session.progress().preprocessed, 1);
    assert_eq!(session.progress().completed, 0);
    drop(session); // Disposes the suspended preprocessing map and owned workload.
    let mut limited = m::memory_session(workload, options, None, Some(3));
    assert!(limited.advance(1).is_none());
    assert!(limited.advance(1).is_none());
    assert_eq!(
        limited.advance(1),
        Some(Err(m::ExecutionError::ExecutionLimitExceeded {}))
    );
}

#[test]
fn chunked_limits_and_engine_errors_match_one_shot() {
    let cpu = c::CpuWorkload {
        algorithm: c::Algorithm::Mlfq {
            time_quantums: vec![1, 2],
            priority_boost_interval: Some(3),
        },
        context_switch_overhead: 2,
        processes: (0..4)
            .map(|i| c::ProcessInput {
                id: format!("P{i}"),
                arrival_time: i,
                cpu_burst: 6,
            })
            .collect(),
    };
    for output_mode in [c::CpuOutputMode::Trace, c::CpuOutputMode::Summary] {
        let options = c::CpuExecutionOptions { output_mode };
        for (scheduling_steps, trace_records) in [(1, 1000), (1000, 1), (1000, 1000)] {
            let limits = c::CpuExecutionLimits {
                scheduling_steps,
                trace_records,
            };
            let expected = c::execute_cpu_with_limits(&cpu, options, limits);
            for chunk in [1, 7] {
                let mut session = c::cpu_session(cpu.clone(), options, Some(limits), None);
                loop {
                    if let Some(result) = session.advance(chunk) {
                        assert_eq!(result, expected);
                        break;
                    }
                }
            }
        }
    }
    for algorithm in [m::Algorithm::Clock {}, m::Algorithm::Optimal {}] {
        let memory = m::MemoryWorkload {
            algorithm,
            frame_count: 3,
            references: vec![1, 2, 3, 4, 5, 6, 0, 1],
        };
        for output_mode in [m::MemoryOutputMode::Trace, m::MemoryOutputMode::Summary] {
            let options = m::MemoryExecutionOptions { output_mode };
            for (processing_steps, trace_records) in [(1, 1000), (1000, 1), (1000, 1000)] {
                let limits = m::MemoryExecutionLimits {
                    processing_steps,
                    trace_records,
                };
                let expected = m::execute_memory_with_limits(&memory, options, limits);
                let mut session = m::memory_session(memory.clone(), options, Some(limits), None);
                assert!(session.advance(0).is_none());
                assert_eq!(session.progress().work_units, 0);
                loop {
                    if let Some(result) = session.advance(1) {
                        assert_eq!(result, expected);
                        break;
                    }
                }
            }
        }
    }
}
