use kernellab_core::{memory::*, workloads::*};
#[test]
fn examples_boundaries_and_policies() {
    for (config, expected) in [
        (
            MemoryPatternConfig::Sequential {
                reference_count: 7,
                page_count: 4,
                starting_page: 2,
            },
            vec![2, 3, 0, 1, 2, 3, 0],
        ),
        (
            MemoryPatternConfig::Repeated {
                reference_count: 8,
                pattern: vec![3, 1, 3],
            },
            vec![3, 1, 3, 3, 1, 3, 3, 1],
        ),
        (
            MemoryPatternConfig::Sequential {
                reference_count: 0,
                page_count: 1,
                starting_page: 0,
            },
            vec![],
        ),
        (
            MemoryPatternConfig::Sequential {
                reference_count: 3,
                page_count: 1,
                starting_page: 0,
            },
            vec![0, 0, 0],
        ),
        (
            MemoryPatternConfig::Sequential {
                reference_count: 2,
                page_count: MAX_SAFE_INTEGER,
                starting_page: MAX_SAFE_INTEGER - 1,
            },
            vec![MAX_SAFE_INTEGER - 1, 0],
        ),
        (
            MemoryPatternConfig::Repeated {
                reference_count: 0,
                pattern: vec![0],
            },
            vec![],
        ),
        (
            MemoryPatternConfig::Repeated {
                reference_count: 2,
                pattern: vec![0],
            },
            vec![0, 0],
        ),
        (
            MemoryPatternConfig::Repeated {
                reference_count: 2,
                pattern: vec![3, 1, 3],
            },
            vec![3, 1],
        ),
        (
            MemoryPatternConfig::Repeated {
                reference_count: 3,
                pattern: vec![3, 1, 3],
            },
            vec![3, 1, 3],
        ),
    ] {
        let result = generate_memory_pattern(&config).unwrap();
        assert_eq!(result.references, expected);
        assert_eq!(result.config, config);
        assert_eq!(result.generator_version, "memory-patterns-v1");
        assert_eq!(result, generate_memory_pattern(&config).unwrap());
        assert_eq!(
            serde_json::from_value::<GeneratedMemoryPattern>(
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
            assert_eq!(input.references, expected);
        }
    }
}
#[test]
fn invalid_and_malformed_patterns() {
    for (config, path) in [
        (
            MemoryPatternConfig::Sequential {
                reference_count: 0,
                page_count: 0,
                starting_page: 0,
            },
            "/pageCount",
        ),
        (
            MemoryPatternConfig::Sequential {
                reference_count: 0,
                page_count: 4,
                starting_page: 4,
            },
            "/startingPage",
        ),
        (
            MemoryPatternConfig::Sequential {
                reference_count: 100001,
                page_count: 1,
                starting_page: 0,
            },
            "/referenceCount",
        ),
        (
            MemoryPatternConfig::Sequential {
                reference_count: 0,
                page_count: 1,
                starting_page: u64::MAX,
            },
            "/startingPage",
        ),
        (
            MemoryPatternConfig::Repeated {
                reference_count: 0,
                pattern: vec![],
            },
            "/pattern",
        ),
        (
            MemoryPatternConfig::Repeated {
                reference_count: 0,
                pattern: vec![0; 100001],
            },
            "/pattern",
        ),
        (
            MemoryPatternConfig::Repeated {
                reference_count: 0,
                pattern: vec![0, u64::MAX],
            },
            "/pattern/1",
        ),
        (
            MemoryPatternConfig::Repeated {
                reference_count: u64::MAX,
                pattern: vec![0],
            },
            "/referenceCount",
        ),
    ] {
        assert_eq!(config.validate().unwrap_err()[0].field, path);
        assert!(generate_memory_pattern(&config).is_err());
    }
    for text in [
        r#"{"type":"repeated","referenceCount":0,"pattern":[],"extra":1}"#,
        r#"{"type":"repeated","referenceCount":1,"pattern":[-1]}"#,
        r#"{"type":"sequential","referenceCount":1,"pageCount":4}"#,
    ] {
        assert!(serde_json::from_str::<MemoryPatternConfig>(text).is_err());
    }
}
