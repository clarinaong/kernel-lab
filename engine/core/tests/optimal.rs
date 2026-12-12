use kernellab_core::memory::*;
fn run(
    frames: u64,
    refs: &[u64],
    algorithm: Algorithm,
    mode: MemoryOutputMode,
) -> MemoryExecutionResult {
    execute_memory(
        &MemoryWorkload {
            algorithm,
            frame_count: frames,
            references: refs.to_vec(),
        },
        MemoryExecutionOptions { output_mode: mode },
    )
    .unwrap()
}
// Independent minimum over every possible occupied-slot eviction.
fn minimum(refs: &[u64], slots: Vec<u64>, capacity: usize) -> u64 {
    let Some((&page, rest)) = refs.split_first() else {
        return 0;
    };
    if slots.contains(&page) {
        return minimum(rest, slots, capacity);
    }
    if slots.len() < capacity {
        let mut slots = slots;
        slots.push(page);
        return 1 + minimum(rest, slots, capacity);
    }
    1 + (0..slots.len())
        .map(|i| {
            let mut next = slots.clone();
            next[i] = page;
            minimum(rest, next, capacity)
        })
        .min()
        .unwrap()
}
#[test]
fn known_case_and_future_updates() {
    let result = run(
        3,
        &[1, 2, 3, 1, 4, 2, 5],
        Algorithm::Optimal {},
        MemoryOutputMode::Trace,
    );
    assert_eq!(
        (
            result.metrics.hits,
            result.metrics.faults,
            result.metrics.evictions
        ),
        (2, 5, 2)
    );
    assert_eq!(
        result
            .final_frames
            .iter()
            .map(|f| f.page)
            .collect::<Vec<_>>(),
        vec![5, 2, 3]
    );
    assert_eq!(
        result
            .events
            .unwrap()
            .iter()
            .map(|e| e.evicted_page)
            .collect::<Vec<_>>(),
        vec![None, None, None, None, Some(1), None, Some(4)]
    );
    let result = run(
        2,
        &[0, 1, 2, 0, 1],
        Algorithm::Optimal {},
        MemoryOutputMode::Trace,
    );
    assert_eq!(result.events.unwrap()[2].evicted_page, Some(1));
}
#[test]
fn exhaustive_minimum_modes_and_serialization() {
    for length in 0..=6 {
        for encoded in 0..3_u64.pow(length) {
            let refs = (0..length)
                .map(|i| (encoded / 3_u64.pow(i)) % 3)
                .collect::<Vec<_>>();
            for frames in [1, 2, 3, MAX_SAFE_INTEGER] {
                let input = MemoryWorkload {
                    algorithm: Algorithm::Optimal {},
                    frame_count: frames,
                    references: refs.clone(),
                };
                let before = input.clone();
                let trace = run(
                    frames,
                    &refs,
                    Algorithm::Optimal {},
                    MemoryOutputMode::Trace,
                );
                let summary = run(
                    frames,
                    &refs,
                    Algorithm::Optimal {},
                    MemoryOutputMode::Summary,
                );
                assert_eq!(trace.metrics, summary.metrics);
                assert_eq!(trace.final_frames, summary.final_frames);
                assert!(summary.events.is_none());
                assert_eq!(
                    trace.metrics.faults,
                    minimum(&refs, vec![], usize::try_from(frames.min(4)).unwrap())
                );
                for algorithm in [Algorithm::Fifo {}, Algorithm::Lru {}] {
                    assert!(
                        trace.metrics.faults
                            <= run(frames, &refs, algorithm, MemoryOutputMode::Summary)
                                .metrics
                                .faults
                    );
                }
                assert_eq!(
                    execute_memory(
                        &input,
                        MemoryExecutionOptions {
                            output_mode: MemoryOutputMode::Trace
                        }
                    )
                    .unwrap(),
                    trace
                );
                assert_eq!(input, before);
                for result in [trace, summary] {
                    assert_eq!(
                        serde_json::from_value::<MemoryExecutionResult>(
                            serde_json::to_value(&result).unwrap()
                        )
                        .unwrap(),
                        result
                    );
                }
            }
        }
    }
}
