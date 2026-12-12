use kernellab_core::memory::*;

fn options(output_mode: MemoryOutputMode) -> MemoryExecutionOptions {
    MemoryExecutionOptions { output_mode }
}
fn limits(processing_steps: u64, trace_records: usize) -> MemoryExecutionLimits {
    MemoryExecutionLimits {
        processing_steps,
        trace_records,
    }
}
fn workload(algorithm: Algorithm, frame_count: u64, references: &[u64]) -> MemoryWorkload {
    MemoryWorkload {
        algorithm,
        frame_count,
        references: references.to_vec(),
    }
}

#[test]
fn bounded_modes_match_native_known_cases_without_changing_inputs() {
    for (algorithm, hits, faults, evictions, pages) in [
        (Algorithm::Fifo {}, 2, 5, 2, vec![4, 5, 3]),
        (Algorithm::Lru {}, 1, 6, 3, vec![5, 4, 2]),
        (Algorithm::Optimal {}, 2, 5, 2, vec![5, 2, 3]),
        (Algorithm::Clock {}, 2, 5, 2, vec![4, 2, 5]),
    ] {
        let input = workload(algorithm, 3, &[1, 2, 3, 1, 4, 2, 5]);
        let before = input.clone();
        for mode in [MemoryOutputMode::Trace, MemoryOutputMode::Summary] {
            let result =
                execute_memory_with_limits(&input, options(mode), limits(100, 100)).unwrap();
            assert_eq!(result, execute_memory(&input, options(mode)).unwrap());
            assert_eq!(
                (
                    result.metrics.hits,
                    result.metrics.faults,
                    result.metrics.evictions
                ),
                (hits, faults, evictions)
            );
            assert_eq!(
                result
                    .final_frames
                    .iter()
                    .map(|frame| frame.page)
                    .collect::<Vec<_>>(),
                pages
            );
        }
        assert_eq!(input, before);
    }
}

#[test]
fn references_and_trace_are_checked_before_allocation_and_validation() {
    let input = workload(Algorithm::Fifo {}, 2, &[0, 1, 0]);
    for mode in [MemoryOutputMode::Trace, MemoryOutputMode::Summary] {
        assert_eq!(
            execute_memory_with_limits(&input, options(mode), limits(2, 100)),
            Err(ExecutionError::ExecutionLimitExceeded {})
        );
        assert!(execute_memory_with_limits(&input, options(mode), limits(3, 3)).is_ok());
    }
    assert_eq!(
        execute_memory_with_limits(&input, options(MemoryOutputMode::Trace), limits(3, 2)),
        Err(ExecutionError::ExecutionLimitExceeded {})
    );
    assert!(
        execute_memory_with_limits(&input, options(MemoryOutputMode::Summary), limits(3, 0))
            .is_ok()
    );
    let oversized_invalid = workload(Algorithm::Optimal {}, 0, &[MAX_SAFE_INTEGER + 1; 10]);
    assert_eq!(
        execute_memory_with_limits(
            &oversized_invalid,
            options(MemoryOutputMode::Trace),
            limits(1, 1)
        ),
        Err(ExecutionError::ExecutionLimitExceeded {})
    );
}

#[test]
fn optimal_preprocessing_is_budgeted_in_both_modes() {
    let input = workload(Algorithm::Optimal {}, 2, &[0, 1, 2, 0]);
    for mode in [MemoryOutputMode::Trace, MemoryOutputMode::Summary] {
        assert_eq!(
            execute_memory_with_limits(&input, options(mode), limits(7, 100)),
            Err(ExecutionError::ExecutionLimitExceeded {})
        );
        assert!(execute_memory_with_limits(&input, options(mode), limits(8, 100)).is_ok());
    }
}

#[test]
fn clock_scans_and_retained_cleared_slots_have_separate_budgets() {
    let input = workload(Algorithm::Clock {}, 2, &[1, 2, 3]);
    for mode in [MemoryOutputMode::Trace, MemoryOutputMode::Summary] {
        assert_eq!(
            execute_memory_with_limits(&input, options(mode), limits(5, 100)),
            Err(ExecutionError::ExecutionLimitExceeded {})
        );
        assert!(execute_memory_with_limits(&input, options(mode), limits(6, 5)).is_ok());
    }
    assert_eq!(
        execute_memory_with_limits(&input, options(MemoryOutputMode::Trace), limits(100, 4)),
        Err(ExecutionError::ExecutionLimitExceeded {})
    );
    let result =
        execute_memory_with_limits(&input, options(MemoryOutputMode::Summary), limits(6, 0))
            .unwrap();
    assert_eq!(
        result.clock,
        Some(ClockState {
            hand: 1,
            reference_bits: vec![true, false]
        })
    );
}

#[test]
fn huge_frame_counts_and_page_values_remain_sparse() {
    for algorithm in [
        Algorithm::Fifo {},
        Algorithm::Lru {},
        Algorithm::Optimal {},
        Algorithm::Clock {},
    ] {
        for references in [vec![], vec![0, MAX_SAFE_INTEGER, 0]] {
            let input = workload(algorithm.clone(), MAX_SAFE_INTEGER, &references);
            let result = execute_memory_with_limits(
                &input,
                options(MemoryOutputMode::Trace),
                limits(10, 10),
            )
            .unwrap();
            assert_eq!(
                result.final_frames.len(),
                if references.is_empty() { 0 } else { 2 }
            );
            assert_eq!(result.events.unwrap().len(), references.len());
        }
    }
}
