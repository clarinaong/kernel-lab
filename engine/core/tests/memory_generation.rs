use kernellab_core::{memory::*, workloads::*};
#[test]
fn bounds_reproduction_and_policies() {
    for seed in [0, 1, 42, MAX_SAFE_INTEGER] {
        for page_count in [1, 7, MAX_SAFE_INTEGER] {
            for reference_count in [0, 20, MAX_GENERATED_REFERENCES] {
                let config = MemoryGenerationConfig {
                    seed,
                    page_count,
                    reference_count,
                };
                let result = generate_memory(&config).unwrap();
                assert_eq!(result, generate_memory(&config).unwrap());
                assert_eq!(result.config, config);
                assert_eq!(result.generator_version, MEMORY_GENERATOR_VERSION);
                assert_eq!(result.references.len() as u64, reference_count);
                assert!(result.references.iter().all(|p| *p < page_count));
                assert_eq!(
                    serde_json::from_value::<GeneratedMemoryWorkload>(
                        serde_json::to_value(&result).unwrap()
                    )
                    .unwrap(),
                    result
                );
                if reference_count == 20 {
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
fn invalid_configuration_is_field_addressable() {
    for (seed, reference_count, page_count, field) in [
        (u64::MAX, 0, 1, "/seed"),
        (0, 100001, 1, "/referenceCount"),
        (0, u64::MAX, 1, "/referenceCount"),
        (0, 0, 0, "/pageCount"),
        (0, 0, u64::MAX, "/pageCount"),
    ] {
        let config = MemoryGenerationConfig {
            seed,
            reference_count,
            page_count,
        };
        let errors = config.validate().unwrap_err();
        assert_eq!(errors[0].field, field);
        let error = generate_memory(&config).unwrap_err();
        assert_eq!(
            serde_json::from_value::<MemoryGenerationError>(serde_json::to_value(&error).unwrap())
                .unwrap(),
            error
        );
    }
    assert!(
        serde_json::from_str::<MemoryGenerationConfig>(
            r#"{"seed":0,"referenceCount":0,"pageCount":1,"extra":0}"#
        )
        .is_err()
    );
}
#[test]
fn golden() {
    let result = generate_memory(&MemoryGenerationConfig {
        seed: 42,
        reference_count: 12,
        page_count: 10,
    })
    .unwrap();
    assert_eq!(result.references, vec![9, 9, 2, 2, 2, 5, 3, 3, 9, 4, 6, 5]);
}
