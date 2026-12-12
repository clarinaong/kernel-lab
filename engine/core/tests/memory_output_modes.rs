use kernellab_core::memory::*;

#[test]
fn modes_match_and_serialize() {
    for frame_count in [1, 3, 10, MAX_SAFE_INTEGER] {
        for references in [
            vec![],
            vec![0, 0, 0],
            vec![0, 1, 2, 3],
            vec![1, 2, 3, 1, 4, 2, 5],
        ] {
            for algorithm in [
                Algorithm::Fifo {},
                Algorithm::Lru {},
                Algorithm::Optimal {},
                Algorithm::Clock {},
            ] {
                let input = MemoryWorkload {
                    algorithm,
                    frame_count,
                    references: references.clone(),
                };
                let trace = execute_fifo_with_options(
                    &input,
                    MemoryExecutionOptions {
                        output_mode: MemoryOutputMode::Trace,
                    },
                );
                let summary = execute_fifo_with_options(
                    &input,
                    MemoryExecutionOptions {
                        output_mode: MemoryOutputMode::Summary,
                    },
                );
                match (trace, summary) {
                    (Ok(trace), Ok(summary)) => {
                        assert_eq!(trace.final_frames, summary.final_frames);
                        assert_eq!(trace.metrics, summary.metrics);
                        assert_eq!(
                            trace.events.as_ref().unwrap(),
                            &execute_fifo(&input).unwrap().events
                        );
                        assert!(summary.events.is_none());
                        for result in [trace, summary] {
                            let value = serde_json::to_value(&result).unwrap();
                            assert_eq!(value["events"].is_null(), result.events.is_none());
                            assert_eq!(
                                serde_json::from_value::<MemoryExecutionResult>(value).unwrap(),
                                result
                            );
                        }
                    }
                    (Err(a), Err(b)) => assert_eq!(a, b),
                    other => panic!("modes disagree: {other:?}"),
                }
            }
        }
    }
    let invalid = MemoryWorkload {
        algorithm: Algorithm::Lru {},
        frame_count: 0,
        references: vec![u64::MAX],
    };
    for mode in [MemoryOutputMode::Trace, MemoryOutputMode::Summary] {
        assert_eq!(
            execute_fifo_with_options(&invalid, MemoryExecutionOptions { output_mode: mode }),
            execute_fifo(&invalid).map(|_| unreachable!())
        );
        let options = MemoryExecutionOptions { output_mode: mode };
        assert_eq!(
            serde_json::from_value::<MemoryExecutionOptions>(
                serde_json::to_value(options).unwrap()
            )
            .unwrap(),
            options
        );
    }
}
