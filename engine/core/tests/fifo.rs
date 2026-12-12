use std::collections::{BTreeMap, HashSet};

use kernellab_core::memory::{
    Algorithm, ExecutionError, MAX_SAFE_INTEGER, MemoryEvent, MemoryRun, MemoryWorkload,
    OccupiedFrame, ReferenceOutcome, execute_fifo,
};
use serde_json::json;

fn workload(frame_count: u64, references: &[u64]) -> MemoryWorkload {
    MemoryWorkload {
        algorithm: Algorithm::Fifo {},
        frame_count,
        references: references.to_vec(),
    }
}

// Replay only the documented deltas, without implementing victim selection.
fn check_invariants(input: &MemoryWorkload, run: &MemoryRun) {
    let mut frames = BTreeMap::new();
    let mut hits = 0;
    let mut faults = 0;
    let mut evictions = 0;
    assert_eq!(run.events.len(), input.references.len());
    for (index, event) in run.events.iter().enumerate() {
        assert_eq!(event.reference_index, u64::try_from(index).unwrap());
        assert_eq!(event.page, input.references[index]);
        assert!(event.frame_index < input.frame_count);
        match event.outcome {
            ReferenceOutcome::Hit => {
                hits += 1;
                assert_eq!(frames.get(&event.frame_index), Some(&event.page));
                assert_eq!(event.evicted_page, None);
            }
            ReferenceOutcome::Fault => {
                faults += 1;
                assert!(!frames.values().any(|page| *page == event.page));
                let previous = frames.insert(event.frame_index, event.page);
                assert_eq!(previous, event.evicted_page);
                evictions += u64::from(previous.is_some());
            }
        }
        assert!(u64::try_from(frames.len()).unwrap() <= input.frame_count);
        assert_eq!(frames.values().collect::<HashSet<_>>().len(), frames.len());
        assert_eq!(frames.get(&event.frame_index), Some(&event.page));
    }
    assert_eq!(run.metrics.hits, hits);
    assert_eq!(run.metrics.faults, faults);
    assert_eq!(run.metrics.evictions, evictions);
    assert_eq!(hits + faults, run.metrics.processed_references);
    assert!(evictions <= faults);
    assert!((0.0..=1.0).contains(&run.metrics.hit_rate));
    assert!((0.0..=1.0).contains(&run.metrics.fault_rate));
    let count = run.metrics.processed_references;
    assert_eq!(
        run.metrics.hit_rate,
        if count == 0 {
            0.0
        } else {
            hits as f64 / count as f64
        }
    );
    assert_eq!(
        run.metrics.fault_rate,
        if count == 0 {
            0.0
        } else {
            faults as f64 / count as f64
        }
    );
    assert_eq!(
        run.final_frames,
        frames
            .into_iter()
            .map(|(frame_index, page)| OccupiedFrame { frame_index, page })
            .collect::<Vec<_>>()
    );
}

#[test]
fn known_case_preserves_fifo_order_on_hits_and_reuses_victim_slots() {
    let input = workload(3, &[1, 2, 3, 1, 4, 2, 5]);
    let run = execute_fifo(&input).unwrap();
    let expected = [
        (1, ReferenceOutcome::Fault, 0, None),
        (2, ReferenceOutcome::Fault, 1, None),
        (3, ReferenceOutcome::Fault, 2, None),
        (1, ReferenceOutcome::Hit, 0, None),
        (4, ReferenceOutcome::Fault, 0, Some(1)),
        (2, ReferenceOutcome::Hit, 1, None),
        (5, ReferenceOutcome::Fault, 1, Some(2)),
    ];
    assert_eq!(
        run.events,
        expected
            .into_iter()
            .enumerate()
            .map(
                |(index, (page, outcome, frame_index, evicted_page))| MemoryEvent {
                    reference_index: u64::try_from(index).unwrap(),
                    page,
                    outcome,
                    frame_index,
                    evicted_page,
                    clock: None,
                }
            )
            .collect::<Vec<_>>()
    );
    assert_eq!(
        run.final_frames,
        vec![
            OccupiedFrame {
                frame_index: 0,
                page: 4
            },
            OccupiedFrame {
                frame_index: 1,
                page: 5
            },
            OccupiedFrame {
                frame_index: 2,
                page: 3
            },
        ]
    );
    assert_eq!(
        (run.metrics.hits, run.metrics.faults, run.metrics.evictions),
        (2, 5, 2)
    );
    assert_eq!(run.metrics.hit_rate, 2.0 / 7.0);
    assert_eq!(run.metrics.fault_rate, 5.0 / 7.0);
    check_invariants(&input, &run);
}

#[test]
fn empty_repeated_unique_one_frame_and_spare_frames() {
    for (frame_count, references, counts) in [
        (1, vec![], (0, 0, 0)),
        (3, vec![], (0, 0, 0)),
        (3, vec![0, 0, 0], (2, 1, 0)),
        (2, vec![0, 1, 2, 3], (0, 4, 2)),
        (1, vec![0, 0, 1, 1, 0], (2, 3, 2)),
        (10, vec![0, 7, 0, 7], (2, 2, 0)),
        (MAX_SAFE_INTEGER, vec![0, MAX_SAFE_INTEGER, 0], (1, 2, 0)),
    ] {
        let input = workload(frame_count, &references);
        let before = input.clone();
        let run = execute_fifo(&input).unwrap();
        assert_eq!(
            (run.metrics.hits, run.metrics.faults, run.metrics.evictions),
            counts
        );
        check_invariants(&input, &run);
        for _ in 0..3 {
            assert_eq!(execute_fifo(&input).unwrap(), run);
        }
        assert_eq!(input, before);
        assert_eq!(
            serde_json::from_str::<MemoryRun>(&serde_json::to_string(&run).unwrap()).unwrap(),
            run
        );
        if frame_count == MAX_SAFE_INTEGER {
            assert_eq!(run.final_frames.len(), 2);
            assert!(run.final_frames.capacity() < 100);
            assert!(run.events.capacity() < 100);
        }
    }
}

#[test]
fn bounded_exhaustive_traces_satisfy_invariants() {
    for frame_count in 1..=5 {
        for encoded in 0..4_u64.pow(6) {
            let references = (0..6)
                .map(|i| (encoded / 4_u64.pow(i)) % 4)
                .collect::<Vec<_>>();
            let input = workload(frame_count, &references);
            check_invariants(&input, &execute_fifo(&input).unwrap());
        }
    }
}

#[test]
fn validates_before_rejecting_unsupported_policies_even_when_empty() {
    for algorithm in [
        Algorithm::Fifo {},
        Algorithm::Lru {},
        Algorithm::Optimal {},
        Algorithm::Clock {},
    ] {
        for (frame_count, references) in [
            (0, vec![]),
            (MAX_SAFE_INTEGER + 1, vec![u64::MAX]),
            (1, vec![u64::MAX]),
        ] {
            let input = MemoryWorkload {
                algorithm: algorithm.clone(),
                frame_count,
                references,
            };
            let expected = ExecutionError::InvalidInput {
                errors: input.validate().unwrap_err(),
            };
            assert_eq!(execute_fifo(&input), Err(expected.clone()));
            assert_eq!(
                serde_json::from_value::<ExecutionError>(serde_json::to_value(&expected).unwrap())
                    .unwrap(),
                expected
            );
        }
        if algorithm != (Algorithm::Fifo {}) {
            for references in [vec![], vec![0, 1]] {
                let input = MemoryWorkload {
                    algorithm: algorithm.clone(),
                    frame_count: 1,
                    references,
                };
                assert_eq!(input.validate(), Ok(()));
                assert_eq!(
                    execute_fifo(&input),
                    Err(ExecutionError::UnsupportedAlgorithm {
                        algorithm: algorithm.clone()
                    })
                );
            }
        }
    }
}

#[test]
fn serialization_uses_camel_case_and_tagged_memory_errors() {
    let run = execute_fifo(&workload(1, &[0, 0, 7])).unwrap();
    assert_eq!(
        serde_json::to_value(run).unwrap(),
        json!({
            "events": [
                {"referenceIndex":0,"page":0,"outcome":"fault","frameIndex":0,"evictedPage":null},
                {"referenceIndex":1,"page":0,"outcome":"hit","frameIndex":0,"evictedPage":null},
                {"referenceIndex":2,"page":7,"outcome":"fault","frameIndex":0,"evictedPage":0}
            ],
            "finalFrames":[{"frameIndex":0,"page":7}],
            "metrics":{"processedReferences":3,"hits":1,"faults":2,"evictions":1,"hitRate":1.0/3.0,"faultRate":2.0/3.0}
        })
    );
    for error in [
        ExecutionError::UnsupportedAlgorithm {
            algorithm: Algorithm::Lru {},
        },
        ExecutionError::ArithmeticOverflow {},
        ExecutionError::AllocationFailed {},
        ExecutionError::InconsistentFrameState {},
    ] {
        let value = serde_json::to_value(&error).unwrap();
        assert!(value["type"].is_string());
        assert_eq!(
            serde_json::from_value::<ExecutionError>(value).unwrap(),
            error
        );
    }
}
