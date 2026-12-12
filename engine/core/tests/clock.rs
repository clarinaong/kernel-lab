use kernellab_core::memory::*;
#[test]
fn clock_replay_modes_and_boundaries() {
    for count in [1, 3, 10, MAX_SAFE_INTEGER] {
        for refs in [
            vec![],
            vec![0, 0, 0],
            vec![0, 1, 2, 3, 4],
            vec![1, 2, 3, 1, 4, 2, 5],
        ] {
            let input = MemoryWorkload {
                algorithm: Algorithm::Clock {},
                frame_count: count,
                references: refs.clone(),
            };
            let before = input.clone();
            let trace = execute_memory(
                &input,
                MemoryExecutionOptions {
                    output_mode: MemoryOutputMode::Trace,
                },
            )
            .unwrap();
            let summary = execute_memory(
                &input,
                MemoryExecutionOptions {
                    output_mode: MemoryOutputMode::Summary,
                },
            )
            .unwrap();
            assert_eq!(trace.clock, summary.clock);
            assert_eq!(trace.metrics, summary.metrics);
            assert_eq!(trace.final_frames, summary.final_frames);
            assert!(summary.events.is_none());
            assert_eq!(
                trace,
                execute_memory(
                    &input,
                    MemoryExecutionOptions {
                        output_mode: MemoryOutputMode::Trace
                    }
                )
                .unwrap()
            );
            assert_eq!(input, before);
            let mut hand = 0;
            let mut bits: Vec<bool> = Vec::new();
            let mut pages = Vec::new();
            for (index, event) in trace.events.as_ref().unwrap().iter().enumerate() {
                assert_eq!(event.reference_index, index as u64);
                assert_eq!(event.page, refs[index]);
                let delta = event.clock.as_ref().unwrap();
                assert_eq!(delta.hand_before, hand);
                for &frame in &delta.cleared_frames {
                    assert!(bits[frame as usize]);
                    bits[frame as usize] = false;
                }
                let slot = event.frame_index as usize;
                if slot == bits.len() {
                    bits.push(false);
                    pages.push(event.page);
                } else if event.outcome == ReferenceOutcome::Fault {
                    assert_eq!(event.evicted_page, Some(pages[slot]));
                    pages[slot] = event.page;
                }
                if event.outcome == ReferenceOutcome::Hit {
                    assert_eq!(hand, delta.hand_after);
                }
                bits[slot] = delta.reference_bit;
                assert!(bits[slot]);
                hand = delta.hand_after;
            }
            assert_eq!(
                trace.clock.as_ref().unwrap(),
                &ClockState {
                    hand,
                    reference_bits: bits
                }
            );
            assert_eq!(
                pages,
                trace
                    .final_frames
                    .iter()
                    .map(|f| f.page)
                    .collect::<Vec<_>>()
            );
            if count == 3 && refs == [1, 2, 3, 1, 4, 2, 5] {
                assert_eq!(
                    (
                        trace.metrics.hits,
                        trace.metrics.faults,
                        trace.metrics.evictions
                    ),
                    (2, 5, 2)
                );
                assert_eq!(pages, vec![4, 2, 5]);
                assert_eq!(
                    trace.clock.as_ref().unwrap(),
                    &ClockState {
                        hand: 0,
                        reference_bits: vec![true, false, true]
                    }
                );
                let events = trace.events.as_ref().unwrap();
                assert_eq!(
                    events[4].clock.as_ref().unwrap().cleared_frames,
                    vec![0, 1, 2]
                );
                assert_eq!(events[6].clock.as_ref().unwrap().cleared_frames, vec![1]);
            }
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
