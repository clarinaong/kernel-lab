use kernellab_core::memory::{
    Algorithm, MAX_SAFE_INTEGER, MemoryWorkload, ValidationCode, ValidationError,
};
use serde_json::json;

fn algorithms() -> [(Algorithm, &'static str); 4] {
    [
        (Algorithm::Fifo {}, "fifo"),
        (Algorithm::Lru {}, "lru"),
        (Algorithm::Optimal {}, "optimal"),
        (Algorithm::Clock {}, "clock"),
    ]
}

fn error(field: &str, code: ValidationCode) -> ValidationError {
    ValidationError {
        field: field.into(),
        code,
    }
}

#[test]
fn all_policies_accept_empty_repeated_sequential_and_unique_references() {
    for (algorithm, _) in algorithms() {
        for references in [
            vec![],
            vec![0],
            vec![0, 0, 0],
            vec![0, 1, 2, 3],
            vec![7, 2, 9, 4],
        ] {
            for frame_count in [1, 10, MAX_SAFE_INTEGER] {
                let input = MemoryWorkload {
                    algorithm: algorithm.clone(),
                    frame_count,
                    references: references.clone(),
                };
                let before = input.clone();
                assert_eq!(input.validate(), Ok(()));
                assert_eq!(input, before);
            }
        }
    }
}

#[test]
fn zero_frames_are_rejected_even_with_no_references() {
    for (algorithm, _) in algorithms() {
        let input = MemoryWorkload {
            algorithm,
            frame_count: 0,
            references: vec![],
        };
        assert_eq!(
            input.validate(),
            Err(vec![error("/frameCount", ValidationCode::MustBePositive)])
        );
    }
}

#[test]
fn safe_integer_limits_are_inclusive_and_do_not_allocate_frames() {
    let input = MemoryWorkload {
        algorithm: Algorithm::Clock {},
        frame_count: MAX_SAFE_INTEGER,
        references: vec![0, MAX_SAFE_INTEGER],
    };
    assert_eq!(input.validate(), Ok(()));
    let encoded = serde_json::to_string(&input).unwrap();
    assert_eq!(
        serde_json::from_str::<MemoryWorkload>(&encoded).unwrap(),
        input
    );
    for frame_count in [MAX_SAFE_INTEGER + 1, u64::MAX] {
        let invalid = MemoryWorkload {
            frame_count,
            ..input.clone()
        };
        assert_eq!(
            invalid.validate(),
            Err(vec![error(
                "/frameCount",
                ValidationCode::ExceedsMaxSafeInteger
            )])
        );
    }
    for page in [MAX_SAFE_INTEGER + 1, u64::MAX] {
        let invalid = MemoryWorkload {
            references: vec![page],
            ..input.clone()
        };
        assert_eq!(
            invalid.validate(),
            Err(vec![error(
                "/references/0",
                ValidationCode::ExceedsMaxSafeInteger
            )])
        );
    }
}

#[test]
fn all_errors_are_reported_in_stable_field_and_reference_order() {
    let mut input = MemoryWorkload {
        algorithm: Algorithm::Fifo {},
        frame_count: 0,
        references: vec![MAX_SAFE_INTEGER + 1, 0, u64::MAX, MAX_SAFE_INTEGER + 1],
    };
    let mut expected = vec![
        error("/frameCount", ValidationCode::MustBePositive),
        error("/references/0", ValidationCode::ExceedsMaxSafeInteger),
        error("/references/2", ValidationCode::ExceedsMaxSafeInteger),
        error("/references/3", ValidationCode::ExceedsMaxSafeInteger),
    ];
    for _ in 0..10 {
        assert_eq!(input.validate(), Err(expected.clone()));
    }
    input.frame_count = MAX_SAFE_INTEGER + 1;
    expected[0].code = ValidationCode::ExceedsMaxSafeInteger;
    assert_eq!(input.validate(), Err(expected));
}

#[test]
fn serialized_shapes_and_round_trips_preserve_reference_order() {
    for (algorithm, tag) in algorithms() {
        let input = MemoryWorkload {
            algorithm,
            frame_count: 5,
            references: vec![9, 0, 2, 9, 1],
        };
        let expected = json!({"algorithm":{"type":tag},"frameCount":5,"references":[9,0,2,9,1]});
        assert_eq!(serde_json::to_value(&input).unwrap(), expected);
        let decoded: MemoryWorkload =
            serde_json::from_str(&serde_json::to_string(&input).unwrap()).unwrap();
        assert_eq!(decoded, input);
        assert_eq!(decoded.validate(), Ok(()));
        let empty = MemoryWorkload {
            references: vec![],
            ..input
        };
        assert_eq!(
            serde_json::from_value::<MemoryWorkload>(serde_json::to_value(&empty).unwrap())
                .unwrap(),
            empty
        );
    }
}

#[test]
fn unknown_fields_and_algorithm_variants_are_rejected() {
    let base = json!({"algorithm":{"type":"fifo"},"frameCount":1,"references":[]});
    let mut extra = base.clone();
    extra["unsupported"] = json!(true);
    assert!(serde_json::from_value::<MemoryWorkload>(extra).is_err());
    for (_, tag) in algorithms() {
        let mut extra = base.clone();
        extra["algorithm"] = json!({"type":tag,"unsupported":true});
        assert!(serde_json::from_value::<MemoryWorkload>(extra).is_err());
    }
    for algorithm in [
        json!({"type":"unknown"}),
        json!({"type":"FIFO"}),
        json!("fifo"),
        json!({}),
    ] {
        let mut invalid = base.clone();
        invalid["algorithm"] = algorithm;
        assert!(serde_json::from_value::<MemoryWorkload>(invalid).is_err());
    }
}

#[test]
fn negative_fractional_and_noninteger_values_are_rejected_during_deserialization() {
    let base = json!({"algorithm":{"type":"lru"},"frameCount":1,"references":[0]});
    for value in [json!(-1), json!(0.5), json!("1"), json!(null)] {
        for field in ["/frameCount", "/references/0"] {
            let mut invalid = base.clone();
            *invalid.pointer_mut(field).unwrap() = value.clone();
            assert!(
                serde_json::from_value::<MemoryWorkload>(invalid).is_err(),
                "{field}: {value}"
            );
        }
    }
    for text in [
        r#"{"algorithm":{"type":"lru"},"frameCount":18446744073709551616,"references":[]}"#,
        r#"{"algorithm":{"type":"lru"},"frameCount":1,"references":[18446744073709551616]}"#,
    ] {
        assert!(serde_json::from_str::<MemoryWorkload>(text).is_err());
    }
}

#[test]
fn semantic_validation_is_explicit_after_deserialization() {
    let input: MemoryWorkload = serde_json::from_value(json!({
        "algorithm":{"type":"optimal"},"frameCount":0,"references":[MAX_SAFE_INTEGER + 1],
    }))
    .unwrap();
    assert_eq!(
        input.validate(),
        Err(vec![
            error("/frameCount", ValidationCode::MustBePositive),
            error("/references/0", ValidationCode::ExceedsMaxSafeInteger),
        ])
    );
}
