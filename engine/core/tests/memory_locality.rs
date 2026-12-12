use kernellab_core::{memory::*, workloads::*};
fn config() -> MemoryLocalityConfig {
    MemoryLocalityConfig {
        seed: 42,
        reference_count: 12,
        page_count: 20,
        working_set_size: 4,
        phase_length: 5,
        hot_access_percentage: 80,
    }
}
#[test]
fn golden() {
    assert_eq!(
        generate_memory_locality(&config()).unwrap().references,
        vec![2, 18, 19, 17, 6, 15, 15, 15, 12, 9, 5, 4]
    );
}
#[test]
fn boundaries_metadata_and_policies() {
    for (pages, size) in [(1, 1), (20, 1), (20, 20), (MAX_SAFE_INTEGER, 7)] {
        for phase_length in [1, 5, 100] {
            for hot_access_percentage in [0, 80, 100] {
                for reference_count in [0, 12] {
                    let config = MemoryLocalityConfig {
                        page_count: pages,
                        working_set_size: size,
                        phase_length,
                        hot_access_percentage,
                        reference_count,
                        ..config()
                    };
                    let result = generate_memory_locality(&config).unwrap();
                    assert_eq!(result, generate_memory_locality(&config).unwrap());
                    assert_eq!(result.config, config);
                    assert_eq!(result.generator_version, "memory-locality-chacha8-v1");
                    assert_eq!(result.pattern, MemoryLocalityPattern::LocalityHeavy);
                    assert_eq!(result.references.len() as u64, reference_count);
                    assert!(result.references.iter().all(|p| *p < pages));
                    assert_eq!(
                        serde_json::from_value::<GeneratedMemoryLocality>(
                            serde_json::to_value(&result).unwrap()
                        )
                        .unwrap(),
                        result
                    );
                    for algorithm in [
                        Algorithm::Fifo {},
                        Algorithm::Lru {},
                        Algorithm::Optimal {},
                        Algorithm::Clock {},
                    ] {
                        let input = MemoryWorkload {
                            algorithm,
                            frame_count: 3,
                            references: result.references.clone(),
                        };
                        assert_eq!(input.validate(), Ok(()));
                        execute_memory(
                            &input,
                            MemoryExecutionOptions {
                                output_mode: MemoryOutputMode::Summary,
                            },
                        )
                        .unwrap();
                        assert_eq!(input.references, result.references);
                    }
                }
            }
        }
    }
}
#[test]
fn invalid_even_when_empty() {
    for field in [
        "seed",
        "reference_count",
        "page_count",
        "working_set_size",
        "phase_length",
        "hot_access_percentage",
    ] {
        let mut value = serde_json::to_value(config()).unwrap();
        let key = match field {
            "reference_count" => "referenceCount",
            "page_count" => "pageCount",
            "working_set_size" => "workingSetSize",
            "phase_length" => "phaseLength",
            "hot_access_percentage" => "hotAccessPercentage",
            _ => field,
        };
        value[key] = serde_json::json!(u64::MAX);
        let invalid: MemoryLocalityConfig = serde_json::from_value(value).unwrap();
        assert!(generate_memory_locality(&invalid).is_err());
    }
    for (size, phase, percent, pages, count) in [
        (0, 1, 50, 10, 0),
        (11, 1, 50, 10, 0),
        (1, 0, 50, 10, 0),
        (1, 1, 101, 10, 0),
        (1, 1, 50, 0, 0),
        (1, 1, 50, 10, 100001),
    ] {
        assert!(
            generate_memory_locality(&MemoryLocalityConfig {
                working_set_size: size,
                phase_length: phase,
                hot_access_percentage: percent,
                page_count: pages,
                reference_count: count,
                ..config()
            })
            .is_err()
        );
    }
    let mut value = serde_json::to_value(config()).unwrap();
    value["extra"] = serde_json::json!(0);
    assert!(serde_json::from_value::<MemoryLocalityConfig>(value).is_err());
}
