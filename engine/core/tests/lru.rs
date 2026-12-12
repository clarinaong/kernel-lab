use kernellab_core::memory::*;
use std::collections::{BTreeMap, HashSet};
fn run(frames: u64, refs: &[u64], mode: MemoryOutputMode) -> MemoryExecutionResult {
    execute_memory(
        &MemoryWorkload {
            algorithm: Algorithm::Lru {},
            frame_count: frames,
            references: refs.to_vec(),
        },
        MemoryExecutionOptions { output_mode: mode },
    )
    .unwrap()
}
#[test]
fn known_case() {
    let result = run(3, &[1, 2, 3, 1, 4, 2, 5], MemoryOutputMode::Trace);
    assert_eq!(
        (
            result.metrics.hits,
            result.metrics.faults,
            result.metrics.evictions
        ),
        (1, 6, 3)
    );
    assert_eq!(result.metrics.hit_rate, 1.0 / 7.0);
    assert_eq!(result.metrics.fault_rate, 6.0 / 7.0);
    assert_eq!(
        result
            .final_frames
            .iter()
            .map(|f| f.page)
            .collect::<Vec<_>>(),
        vec![5, 4, 2]
    );
    assert_eq!(
        result
            .events
            .unwrap()
            .iter()
            .map(|e| e.evicted_page)
            .collect::<Vec<_>>(),
        vec![None, None, None, None, Some(2), Some(3), Some(1)]
    );
}
#[test]
fn modes_invariants_serialization_and_stack_property() {
    for refs in [
        vec![],
        vec![0, 0, 0],
        vec![0, 1, 2, 3],
        vec![1, 2, 3, 1, 4, 2, 5],
        vec![0, 1, 0, 2, 1, 3, 0],
    ] {
        let mut previous = u64::MAX;
        for count in [1, 2, 3, 10, MAX_SAFE_INTEGER] {
            let input = MemoryWorkload {
                algorithm: Algorithm::Lru {},
                frame_count: count,
                references: refs.clone(),
            };
            let before = input.clone();
            let trace = run(count, &refs, MemoryOutputMode::Trace);
            let summary = run(count, &refs, MemoryOutputMode::Summary);
            assert_eq!(trace.final_frames, summary.final_frames);
            assert_eq!(trace.metrics, summary.metrics);
            assert!(summary.events.is_none());
            assert_eq!(trace, run(count, &refs, MemoryOutputMode::Trace));
            assert_eq!(input, before);
            assert!(trace.metrics.faults <= previous);
            previous = trace.metrics.faults;
            assert_eq!(trace.metrics.hits + trace.metrics.faults, refs.len() as u64);
            assert!(trace.metrics.evictions <= trace.metrics.faults);
            let mut frames = BTreeMap::new();
            for (index, event) in trace.events.as_ref().unwrap().iter().enumerate() {
                assert_eq!(event.reference_index, index as u64);
                assert_eq!(event.page, refs[index]);
                if event.outcome == ReferenceOutcome::Fault {
                    assert_eq!(
                        frames.insert(event.frame_index, event.page),
                        event.evicted_page
                    );
                }
                assert_eq!(frames.get(&event.frame_index), Some(&event.page));
                assert!(frames.len() as u64 <= count);
                assert_eq!(frames.values().collect::<HashSet<_>>().len(), frames.len());
            }
            assert_eq!(
                trace
                    .final_frames
                    .iter()
                    .map(|f| (f.frame_index, f.page))
                    .collect::<BTreeMap<_, _>>(),
                frames
            );
            for result in [trace, summary] {
                assert_eq!(
                    serde_json::from_str::<MemoryExecutionResult>(
                        &serde_json::to_string(&result).unwrap()
                    )
                    .unwrap(),
                    result
                );
            }
        }
    }
}
#[test]
fn validation_and_support() {
    for mode in [MemoryOutputMode::Trace, MemoryOutputMode::Summary] {
        for algorithm in [
            Algorithm::Fifo {},
            Algorithm::Lru {},
            Algorithm::Optimal {},
            Algorithm::Clock {},
        ] {
            let mut input = MemoryWorkload {
                algorithm: algorithm.clone(),
                frame_count: 0,
                references: vec![u64::MAX],
            };
            let options = MemoryExecutionOptions { output_mode: mode };
            assert_eq!(
                execute_memory(&input, options),
                Err(ExecutionError::InvalidInput {
                    errors: input.validate().unwrap_err()
                })
            );
            input.frame_count = 1;
            input.references.clear();
            if matches!(algorithm, Algorithm::Optimal {} | Algorithm::Clock {}) {
                assert_eq!(
                    execute_memory(&input, options),
                    Err(ExecutionError::UnsupportedAlgorithm { algorithm })
                );
            }
        }
    }
}
